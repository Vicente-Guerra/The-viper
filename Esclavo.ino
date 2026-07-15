#include <esp_now.h>
#include <WiFi.h>
#include <Wire.h>
#include <Adafruit_PWMServoDriver.h>
#include <SPIFFS.h>
#include <ArduinoJson.h>

// Pines analógicos de sensores de gas (ADC)
#define PIN_MQ2 33   // Sensor MQ-2 (Gas combustible)
#define PIN_MQ9 32   // Sensor MQ-9 (Monóxido de carbono)
#define PIN_MQ7 34   // Sensor MQ-7 (CO de alta sensibilidad)

// Instanciamos el controlador I2C PCA9685
Adafruit_PWMServoDriver pwm = Adafruit_PWMServoDriver();

// --- LÓGICA DE SENSORES I2C (SIN LIBRERÍAS EXTERNAS) ---
bool sensorAHT20_detectado = false;
bool sensorBMP280_detectado = false;

void inicializarI2C() {
    // El controlador de servos pwm ya llama a Wire.begin() internamente,
    // pero nos aseguramos de escanear los sensores en el bus I2C:
    Wire.beginTransmission(0x38); // AHT20
    if (Wire.endTransmission() == 0) {
        sensorAHT20_detectado = true;
        Serial.println("✅ Sensor I2C AHT20 detectado en 0x38");
        
        // Inicializar AHT20
        delay(40);
        Wire.beginTransmission(0x38);
        Wire.write(0xBE); // Inicialización
        Wire.write(0x08);
        Wire.write(0x00);
        Wire.endTransmission();
        delay(10);
    }
    
    Wire.beginTransmission(0x76); // BMP280 / BME280 en dirección estándar 1
    if (Wire.endTransmission() == 0) {
        sensorBMP280_detectado = true;
        Serial.println("✅ Sensor I2C BMP280/BME280 detectado en 0x76");
    } else {
        Wire.beginTransmission(0x77); // BMP280 / BME280 en dirección estándar 2
        if (Wire.endTransmission() == 0) {
            sensorBMP280_detectado = true;
            Serial.println("✅ Sensor I2C BMP280/BME280 detectado en 0x77");
        }
    }
}

void leerAHT20(float &temp, float &hum) {
    Wire.beginTransmission(0x38);
    Wire.write(0xAC); // Medición
    Wire.write(0x33);
    Wire.write(0x00);
    Wire.endTransmission();
    delay(80); // Esperar a que la conversión termine
    
    Wire.requestFrom(0x38, 6);
    if (Wire.available() >= 6) {
        uint8_t state = Wire.read();
        uint32_t raw_hum = Wire.read();
        raw_hum <<= 8;
        raw_hum |= Wire.read();
        raw_hum <<= 4;
        uint8_t byte3 = Wire.read();
        raw_hum |= (byte3 >> 4);
        
        uint32_t raw_temp = (byte3 & 0x0F);
        raw_temp <<= 8;
        raw_temp |= Wire.read();
        raw_temp <<= 8;
        raw_temp |= Wire.read();
        
        hum = ((float)raw_hum / 1048576.0) * 100.0;
        temp = ((float)raw_temp / 1048576.0) * 200.0 - 50.0;
    }
}

void obtenerLecturasSensores(int &mq2Val, int &mq9Val, int &mq7Val, int &tempVal, int &presVal, int &humVal) {
    mq2Val = analogRead(PIN_MQ2);
    mq9Val = analogRead(PIN_MQ9);
    mq7Val = analogRead(PIN_MQ7);

    // Valores por defecto: Simulación elegante si no hay sensores físicos conectados
    float t = 24.5 + (sin(millis() / 5000.0) * 2.0); // Simular oscilación de temperatura
    float h = 55.0 + (cos(millis() / 5000.0) * 5.0); // Simular oscilación de humedad
    float p = 1013.0 + (sin(millis() / 10000.0) * 3.0); // Simular oscilación de presión

    if (sensorAHT20_detectado) {
        float aht_t = 0, aht_h = 0;
        leerAHT20(aht_t, aht_h);
        if (aht_t > -40.0 && aht_t < 120.0) {
            t = aht_t;
            h = aht_h;
        }
    }
    
    tempVal = (int)t;
    presVal = (int)p;
    humVal = (int)h;
}

// Arreglos de calibración física del hardware
int servosMin[] = {150, 150, 265, 150, 300, 150, 150};
int servosMax[] = {700, 405, 495, 475, 550, 600, 600};

// --- PROTOCOLO DE COMUNICACIÓN UNIFICADO ---
typedef struct struct_message {
    int tipo;            // 1 = Manual, 2 = Guardar Rutina, 3 = Ejecutar Rutina, 4 = Detener
    char nombre[32];     
    int servos[7];       // Ángulos de la web (0-180)
    int pasoIndex;       
    int totalPasos;      
} struct_message;

struct_message rxData;

// Variables de Control Autónomo Interno con Millis
bool reproduciendoAutonomo = false;
String rutinaCargada = "";
JsonDocument docInterno;
int pasoActual = 0;
int totalPasosInternos = 0;
unsigned long cronometroServo = 0;

// Registro de la MAC del Master para responder con telemetría
uint8_t masterMac[6];
bool masterMacRegistrado = false;
unsigned long cronometroTelemetria = 0;

// Rastrear la última posición comandada de los servos (para no soltar la pinza en emergencias)
int ultimosAngulos[7] = {90, 90, 90, 90, 90, 90, 90};
bool enPosicionDeSeguridad = false;

// Variables de suavizado e interpolación de velocidad para los servos
int angulosActuales[7] = {90, 90, 90, 90, 90, 90, 90};
int angulosObjetivo[7] = {90, 90, 90, 90, 90, 90, 90};
unsigned long ultimoPasoSuave = 0;

// Variables dinámicas de canales y cantidad de articulaciones
int totalArticulaciones = 7;
int canalesServos[7] = {0, 1, 2, 3, 4, 5, 6}; // Por defecto canales 0, 1, 2, 3, 4, 5, 6
int mascaraSensores = 63; // Bits: 0=MQ2, 1=MQ9, 2=MQ7, 3=Temp, 4=Pres, 5=Hum (1=Habilitado)

void cargarConfiguracionLocal() {
    if (SPIFFS.exists("/config.json")) {
        File f = SPIFFS.open("/config.json", "r");
        if (f) {
            JsonDocument doc;
            deserializeJson(doc, f);
            f.close();
            totalArticulaciones = doc["cantidad"] | 7;
            mascaraSensores = doc["sensores"] | 63;
            JsonArray arr = doc["canales"];
            for (int i = 0; i < 7; i++) {
                if (i < arr.size()) {
                    canalesServos[i] = arr[i];
                } else {
                    canalesServos[i] = i;
                }
            }
            Serial.printf("⚙️ Configuración cargada: %d articulaciones, máscara sensores: %d, canales [%d, %d, %d, %d, %d, %d, %d]\n",
                          totalArticulaciones, mascaraSensores, canalesServos[0], canalesServos[1], canalesServos[2], canalesServos[3], canalesServos[4], canalesServos[5], canalesServos[6]);
        }
    }
}

void guardarConfiguracionLocal(int cantidad, int* canales, int sensores) {
    File f = SPIFFS.open("/config.json", "w");
    if (f) {
        JsonDocument doc;
        doc["cantidad"] = cantidad;
        doc["sensores"] = sensores;
        JsonArray arr = doc.createNestedArray("canales");
        for (int i = 0; i < 7; i++) {
            arr.add(canales[i]);
        }
        serializeJson(doc, f);
        f.close();
        Serial.println("⚙️ Configuración guardada en SPIFFS.");
    }
}

// Variables temporales de armado de tramas
JsonDocument docConstruccion;
String nombreArchivoConstruccion = "";

// Función para registrar dinámicamente al Master
void asegurarMasterPeer(const uint8_t *mac) {
  if (!esp_now_is_peer_exist(mac)) {
    esp_now_peer_info_t peerInfo = {};
    memcpy(peerInfo.peer_addr, mac, 6);
    peerInfo.channel = 0; 
    peerInfo.encrypt = false;
    if (esp_now_add_peer(&peerInfo) != ESP_OK) {
      Serial.println("❌ Fallo al registrar el Master en ESP-NOW");
    }
  }
}

// Función centralizada para mover los actuadores físicos a través de I2C
void moverMotoresFisicos(int s0, int s1, int s2, int s3, int s4, int s5 = 90, int s6 = 90) {
    angulosObjetivo[0] = s0;
    angulosObjetivo[1] = s1;
    angulosObjetivo[2] = s2;
    angulosObjetivo[3] = s3;
    angulosObjetivo[4] = s4;
    angulosObjetivo[5] = s5;
    angulosObjetivo[6] = s6;

    // Rastrear el último ángulo comandado para emergencias
    ultimosAngulos[0] = s0;
    ultimosAngulos[1] = s1;
    ultimosAngulos[2] = s2;
    ultimosAngulos[3] = s3;
    ultimosAngulos[4] = s4;
    ultimosAngulos[5] = s5;
    ultimosAngulos[6] = s6;
}

// --- CALLBACK DE RECEPCIÓN (ESP-NOW) ---
void OnDataRecv(const esp_now_recv_info* info, const uint8_t* incomingData, int len) {
  memcpy(&rxData, incomingData, sizeof(rxData));
  
  // Guardar y asegurar el peer del master dinámicamente
  if (!masterMacRegistrado && info != NULL) {
    memcpy(masterMac, info->src_addr, 6);
    asegurarMasterPeer(masterMac);
    masterMacRegistrado = true;
    Serial.printf("🔗 Master detectado y registrado: %02X:%02X:%02X:%02X:%02X:%02X\n",
                  masterMac[0], masterMac[1], masterMac[2], masterMac[3], masterMac[4], masterMac[5]);
  }
  
  // Condición de seguridad por hardware ante lecturas de Gas peligrosas
  int DatosMQ2 = analogRead(PIN_MQ2);
  int DatosMQ9 = analogRead(PIN_MQ9);
  int DatosMQ7 = analogRead(PIN_MQ7);
  if (!(mascaraSensores & 1)) DatosMQ2 = 0;
  if (!(mascaraSensores & 2)) DatosMQ9 = 0;
  if (!(mascaraSensores & 4)) DatosMQ7 = 0;
  if (DatosMQ2 > 1000 || DatosMQ9 > 1000 || DatosMQ7 > 1000) {
    reproduciendoAutonomo = false;
    if (!enPosicionDeSeguridad) {
      enPosicionDeSeguridad = true;
      // Posición segura: Base 90, Hombro 30, Codo 150, Muñeca 90, Pinza sin cambios
      moverMotoresFisicos(90, 30, 150, 90, ultimosAngulos[4], ultimosAngulos[5], ultimosAngulos[6]);
      Serial.println("🚨 ¡Interrupción por Sensor Crítico Segura! Moviendo a posición de seguridad (OnDataRecv).");
    }
    
    // Envío inmediato de reporte de emergencia al Master
    if (masterMacRegistrado) {
      struct_message txTelemetria;
      txTelemetria.tipo = 5; // Telemetría de emergencia
      txTelemetria.nombre[0] = '\0';
      txTelemetria.pasoIndex = max(max(DatosMQ2, DatosMQ9), DatosMQ7);
      txTelemetria.totalPasos = 0;
      memset(txTelemetria.servos, 0, sizeof(txTelemetria.servos));
      txTelemetria.servos[0] = DatosMQ2;
      txTelemetria.servos[4] = DatosMQ9;
      txTelemetria.servos[5] = DatosMQ7;
      esp_now_send(masterMac, (uint8_t *) &txTelemetria, sizeof(txTelemetria));
    }
    return;
  }

  // CASO 1: Control Manual Directo desde el Canvas o Botones HMI
  if (rxData.tipo == 1) {
    reproduciendoAutonomo = false; // Interrumpe cualquier automatización en ejecución
    moverMotoresFisicos(rxData.servos[0], rxData.servos[1], rxData.servos[2], rxData.servos[3], rxData.servos[4], rxData.servos[5], rxData.servos[6]);
    Serial.printf("[MANUAL] Ejes movidos a: %d°, %d°, %d°, %d°, %d°, %d°, %d°\n", 
                  rxData.servos[0], rxData.servos[1], rxData.servos[2], rxData.servos[3], rxData.servos[4], rxData.servos[5], rxData.servos[6]);
  }
  
  // CASO 2: Recepción y Reconstrucción Automatizada del JSON enviado globalmente
  else if (rxData.tipo == 2) {
    String nombreRutina = String(rxData.nombre);
    
    if (rxData.pasoIndex == 0) {
      docConstruccion.clear();
      docConstruccion["nombre"] = nombreRutina;
      docConstruccion.createNestedArray("pasos");
      nombreArchivoConstruccion = "/" + nombreRutina + ".json";
      Serial.println("📥 Sincronizando y clonando rutina global: " + nombreRutina);
    }
    
    JsonArray pasoMatriz = docConstruccion["pasos"].createNestedArray();
    for(int s=0; s<7; s++) {
      pasoMatriz.add(rxData.servos[s]);
    }
    
    // Si llegó el último elemento del paquete, bajamos el JSON a la memoria SPIFFS local
    if (rxData.pasoIndex == rxData.totalPasos - 1) {
      File f = SPIFFS.open(nombreArchivoConstruccion, FILE_WRITE);
      if (f) {
        serializeJson(docConstruccion, f);
        f.close();
        Serial.println("💾 Rutina copiada con éxito en Flash Local: " + nombreArchivoConstruccion);
      }
      docConstruccion.clear();
    }
  }
  
  // CASO 3: Orden corta del Maestro para REPRODUCIR
  else if (rxData.tipo == 3) {
    String path = "/" + String(rxData.nombre) + ".json";
    File f = SPIFFS.open(path, "r");
    if (f) {
      DeserializationError err = deserializeJson(docInterno, f);
      f.close();
      if (!err) {
        pasoActual = 0;
        totalPasosInternos = docInterno["pasos"].size();
        cronometroServo = millis();
        rutinaCargada = String(rxData.nombre);
        reproduciendoAutonomo = true;
        Serial.println("▶️ Arrancando ciclo autónomo interno para: " + path);
      }
    } else {
      Serial.println("❌ Esta rutina no existe en mi memoria SPIFFS local: " + path);
    }
  }
  
  // CASO 4: Orden corta del Maestro para DETENER
  else if (rxData.tipo == 4) {
    reproduciendoAutonomo = false;
    Serial.println("⏹️ Automatización pausada de inmediato.");
  }
  
  // CASO 6: Orden del Maestro para ELIMINAR RUTINA localmente
  else if (rxData.tipo == 6) {
    String path = "/" + String(rxData.nombre) + ".json";
    if (SPIFFS.exists(path)) {
      SPIFFS.remove(path);
      Serial.println("🗑️ Rutina eliminada de mi memoria SPIFFS local: " + path);
      if (rutinaCargada == String(rxData.nombre)) {
        reproduciendoAutonomo = false;
        rutinaCargada = "";
      }
    } else {
      Serial.println("⚠️ Intento de eliminación fallido: No tengo esa rutina en mi flash local: " + path);
    }
  }
  
  // CASO 7: Configuración de Canales y Cantidad de Articulaciones (OTA desde HMI)
  else if (rxData.tipo == 7) {
    totalArticulaciones = rxData.pasoIndex;
    mascaraSensores = rxData.totalPasos; // El master envía la máscara en totalPasos
    for (int i = 0; i < 7; i++) {
        canalesServos[i] = rxData.servos[i];
    }
    guardarConfiguracionLocal(totalArticulaciones, canalesServos, mascaraSensores);
    Serial.printf("⚙️ Nueva Configuración de Canales y Sensores Recibida: %d joints, máscara: %d en [%d, %d, %d, %d, %d, %d, %d]\n",
                  totalArticulaciones, mascaraSensores, canalesServos[0], canalesServos[1], canalesServos[2], canalesServos[3], canalesServos[4], canalesServos[5], canalesServos[6]);
  }
}

void setup() {
  Serial.begin(115200);
  delay(1000);
  
  // Iniciar la placa PCA9685 por I2C
  pwm.begin();
  pwm.setPWMFreq(50);
  Serial.println("Módulo PCA9685 Sincronizado por I2C.");

  // Inicializar bus I2C y buscar sensores adicionales
  inicializarI2C();

  if(!SPIFFS.begin(true)){
    Serial.println("Fallo crítico al montar SPIFFS local en Esclavo");
    return;
  }

  // Cargar mapeo dinámico de canales y articulaciones desde la flash local
  cargarConfiguracionLocal();

  // Posicionar servos físicamente en posición neutra al iniciar (90 grados) en sus canales dinámicos
  for (int i = 0; i < totalArticulaciones; i++) {
      int pulso = map(90, 0, 180, servosMin[i], servosMax[i]);
      pulso = constrain(pulso, servosMin[i], servosMax[i]);
      pwm.setPWM(canalesServos[i], 0, pulso);
  }

  // Pines de monitoreo de gas
  pinMode(PIN_MQ2, INPUT);
  pinMode(PIN_MQ9, INPUT);
  pinMode(PIN_MQ7, INPUT);

  WiFi.mode(WIFI_STA);
  delay(100); // Dar un breve tiempo para iniciar la interfaz de hardware

  if (esp_now_init() != ESP_OK) {
    Serial.println("Error inicializando ESP-NOW");
    return;
  }

  Serial.println("=========================================");
  Serial.print("MI DIRECCIÓN MAC ES: ");
  Serial.println(WiFi.macAddress());
  Serial.println("=========================================");

  esp_now_register_recv_cb(OnDataRecv);
  Serial.println("Esclavo listo para trabajar de forma distribuida.");
}

void loop() {
  // 1. Interpolación de velocidad para lograr movimientos suaves y controlados
  unsigned long ahora = millis();
  if (ahora - ultimoPasoSuave >= 20) { // Cada 20ms realiza un micro-paso de 1 grado
     ultimoPasoSuave = ahora;
     bool huboCambio = false;
     for (int i = 0; i < totalArticulaciones; i++) {
         if (angulosActuales[i] < angulosObjetivo[i]) {
             angulosActuales[i]++;
             huboCambio = true;
         } else if (angulosActuales[i] > angulosObjetivo[i]) {
             angulosActuales[i]--;
             huboCambio = true;
         }
     }
     if (huboCambio) {
         for (int i = 0; i < totalArticulaciones; i++) {
             int pulso = map(angulosActuales[i], 0, 180, servosMin[i], servosMax[i]);
             pulso = constrain(pulso, servosMin[i], servosMax[i]);
             pwm.setPWM(canalesServos[i], 0, pulso);
         }
     }
  }

  int mq2Val = 0, mq9Val = 0, mq7Val = 0, tempVal = 0, presVal = 0, humVal = 0;
  obtenerLecturasSensores(mq2Val, mq9Val, mq7Val, tempVal, presVal, humVal);

  // Verificación constante de los sensores de gas durante la rutina autónoma o de reposo
  if (mq2Val > 1000 || mq9Val > 1000 || mq7Val > 1000) {
     reproduciendoAutonomo = false;
     if (!enPosicionDeSeguridad) {
        enPosicionDeSeguridad = true;
        // Posición segura: Base 90, Hombro 30, Codo 150, Muñeca 90, Pinza sin cambios
        moverMotoresFisicos(90, 30, 150, 90, ultimosAngulos[4], ultimosAngulos[5], ultimosAngulos[6]);
        Serial.println("🚨 Interrupción crítica por sensor durante Loop. Moviendo a posición de seguridad.");
     }
     
     // Envío inmediato de reporte de emergencia si cambia bruscamente a crítico
     static unsigned long ultimaAlertaEmergencia = 0;
     if (masterMacRegistrado && millis() - ultimaAlertaEmergencia >= 1000) {
        ultimaAlertaEmergencia = millis();
        struct_message txTelemetria;
        txTelemetria.tipo = 5; // Telemetría de emergencia
        txTelemetria.nombre[0] = '\0';
        txTelemetria.pasoIndex = max(max(mq2Val, mq9Val), mq7Val);
        txTelemetria.totalPasos = 0;
        txTelemetria.servos[0] = mq2Val;
        txTelemetria.servos[1] = tempVal;
        txTelemetria.servos[2] = presVal;
        txTelemetria.servos[3] = humVal;
        txTelemetria.servos[4] = mq9Val;
        txTelemetria.servos[5] = mq7Val;
        esp_now_send(masterMac, (uint8_t *) &txTelemetria, sizeof(txTelemetria));
     }
  } else {
     // Restablecer la bandera si baja del umbral crítico
     enPosicionDeSeguridad = false;
  }

  // Enviar telemetría periódicamente al Master (cada 1 segundo en condiciones normales)
  if (masterMacRegistrado && mq2Val <= 1000 && mq9Val <= 1000 && mq7Val <= 1000 && millis() - cronometroTelemetria >= 1000) {
    cronometroTelemetria = millis();
    struct_message txTelemetria;
    txTelemetria.tipo = 5; // Telemetría normal
    txTelemetria.nombre[0] = '\0';
    txTelemetria.pasoIndex = max(max(mq2Val, mq9Val), mq7Val);
    txTelemetria.totalPasos = 0;
    
    // Empaquetar: servos[0]=MQ2, [1]=Temp, [2]=Pres, [3]=Hum, [4]=MQ9, [5]=MQ7
    txTelemetria.servos[0] = mq2Val;
    txTelemetria.servos[1] = tempVal;
    txTelemetria.servos[2] = presVal;
    txTelemetria.servos[3] = humVal;
    txTelemetria.servos[4] = mq9Val;
    txTelemetria.servos[5] = mq7Val;
    
    esp_now_send(masterMac, (uint8_t *) &txTelemetria, sizeof(txTelemetria));
  }

  // Bucle temporal asíncrono autónomo del brazo (Ejecución local)
  if (reproduciendoAutonomo && totalPasosInternos > 0) {
    if (millis() - cronometroServo >= 2000) { // Pausa de exactamente 2 segundos (2000ms) entre pasos
      cronometroServo = millis();

      JsonArray paso = docInterno["pasos"][pasoActual];
      moverMotoresFisicos(
          paso[0] | 90, 
          paso[1] | 90, 
          paso[2] | 90, 
          paso[3] | 90, 
          paso[4] | 90, 
          paso[5] | 90, 
          paso[6] | 90
      );
      
      Serial.printf("[EJECUCIÓN] Rutina: '%s' | Paso %d/%d\n", 
                    rutinaCargada.c_str(), pasoActual + 1, totalPasosInternos);
                     
      pasoActual++;
      if (pasoActual >= totalPasosInternos) {
        pasoActual = 0; // Bucle infinito local
      }
    }
  }
}