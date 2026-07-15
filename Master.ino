#include <WiFi.h>
#include <ESPAsyncWebServer.h>
#include <SPIFFS.h>
#include <ArduinoJson.h>
#include <esp_now.h>

AsyncWebServer server(80);

// --- PROTOCOLO DE COMUNICACIÓN ROBUSTO ---
typedef struct struct_message {
    int tipo;            // 1 = Manual, 2 = Guardar Rutina, 3 = Ejecutar Rutina, 4 = Detener
    char nombre[32];     // Nombre de la rutina (ej. "soldar")
    int servos[7];       // Ángulos de los servos (0-180) de la HMI
    int pasoIndex;       // Índice del paso actual transmitido
    int totalPasos;      // Cantidad de pasos totales de la rutina
} struct_message;

struct_message txData; // Estructura de transmisión
uint8_t broadcastAddress[6]; 

// --- REGISTRO Y MONITOREO DE TELEMETRÍA DE ESCLAVOS ---
typedef struct {
    uint8_t mac[6];
    int mq2Valor;
    int mq9Valor;
    int mq7Valor;
    int tempValor;
    int presValor;
    int humValor;
    unsigned long ultimaActualizacion;
} esclavo_estado_t;

#define MAX_ESCLAVOS 10
esclavo_estado_t tablaEsclavos[MAX_ESCLAVOS];
int totalEsclavosTabla = 0;

// Callback de recepción para capturar telemetría (ESP-NOW)
void OnDataRecv(const esp_now_recv_info* info, const uint8_t* incomingData, int len) {
  struct_message rxData;
  if (len == sizeof(rxData) && info != NULL) {
    memcpy(&rxData, incomingData, sizeof(rxData));
    if (rxData.tipo == 5) { // Telemetría de gas MQ y sensores I2C
      int index = -1;
      // Buscar si ya existe este esclavo en la tabla
      for (int i = 0; i < totalEsclavosTabla; i++) {
        if (memcmp(tablaEsclavos[i].mac, info->src_addr, 6) == 0) {
          index = i;
          break;
        }
      }
      // Si no existe y hay espacio, agregarlo
      if (index == -1 && totalEsclavosTabla < MAX_ESCLAVOS) {
        index = totalEsclavosTabla;
        memcpy(tablaEsclavos[index].mac, info->src_addr, 6);
        totalEsclavosTabla++;
      }
      
      // Actualizar los datos del esclavo
      if (index != -1) {
        tablaEsclavos[index].mq2Valor = rxData.servos[0];  // Valor analógico de gas MQ2
        tablaEsclavos[index].mq9Valor = rxData.servos[4];  // Valor analógico de gas MQ9
        tablaEsclavos[index].mq7Valor = rxData.servos[5];  // Valor analógico de gas MQ7
        tablaEsclavos[index].tempValor = rxData.servos[1]; // Temperatura I2C
        tablaEsclavos[index].presValor = rxData.servos[2]; // Presión I2C
        tablaEsclavos[index].humValor = rxData.servos[3];  // Humedad I2C
        tablaEsclavos[index].ultimaActualizacion = millis();
        
        Serial.printf("📡 Telemetría recibida de [%02X:%02X:%02X:%02X:%02X:%02X] | MQ-2: %d | MQ-9: %d | MQ-7: %d | Temp: %d°C | Pres: %d hPa | Hum: %d%%\n",
                      info->src_addr[0], info->src_addr[1], info->src_addr[2],
                      info->src_addr[3], info->src_addr[4], info->src_addr[5],
                      rxData.servos[0], rxData.servos[4], rxData.servos[5], rxData.servos[1], rxData.servos[2], rxData.servos[3]);
      }
    }
  }
}

// Callback de diagnóstico de envío
void OnDataSent(const wifi_tx_info_t *tx_info, esp_now_send_status_t status) {
  Serial.print("\r\nÚltimo estado de envío ESP-NOW: ");
  if (status == ESP_NOW_SEND_SUCCESS) {
    Serial.println("Éxito (Entregado)");
  } else {
    Serial.println("Fallo (Dispositivo fuera de rango o apagado)");
  }
}

// Convierte el String MAC de la interfaz web o JSON a un arreglo de bytes
void stringToMac(String macStr, uint8_t *macAddr) {
  for (int i = 0; i < 6; i++) {
    macAddr[i] = strtol(macStr.substring(i * 3, i * 3 + 2).c_str(), NULL, 16);
  }
}

// Registra dinámicamente el esclavo si no existe en la tabla de Peers
void asegurarPeer(uint8_t *mac) {
  if (!esp_now_is_peer_exist(mac)) {
    esp_now_peer_info_t peerInfo = {};
    memcpy(peerInfo.peer_addr, mac, 6);
    peerInfo.channel = 0; 
    peerInfo.encrypt = false;
    if (esp_now_add_peer(&peerInfo) != ESP_OK) {
      Serial.println("❌ Fallo crítico al registrar el Esclavo en ESP-NOW");
    }
  }
}

void setup() {
  Serial.begin(115200);
  delay(1000); 
  
  if(!SPIFFS.begin(true)){
    Serial.println("Error crítico al montar SPIFFS en el Master");
    return;
  }

  WiFi.mode(WIFI_AP_STA);
  WiFi.softAP("The_Viper_Net", "12345678");
  Serial.print("Canal WiFi del Master: ");
  Serial.println(WiFi.channel());

  if (esp_now_init() != ESP_OK) {
    Serial.println("Error inicializando ESP-NOW en Master");
    return;
  }
  esp_now_register_send_cb(OnDataSent);
  esp_now_register_recv_cb(OnDataRecv);

  // --- RUTAS DEL SERVIDOR WEB HMI ---
  server.on("/", HTTP_GET, [](AsyncWebServerRequest *r){ r->send(SPIFFS, "/index.html", "text/html"); });
  server.on("/style.css", HTTP_GET, [](AsyncWebServerRequest *r){ r->send(SPIFFS, "/style.css", "text/css"); });
  server.on("/script.js", HTTP_GET, [](AsyncWebServerRequest *r){ r->send(SPIFFS, "/script.js", "application/javascript"); });
  server.on("/brazo.png", HTTP_GET, [](AsyncWebServerRequest *r){ r->send(SPIFFS, "/brazo.png", "image/png"); });
  server.on("/icono.png", HTTP_GET, [](AsyncWebServerRequest *r){ r->send(SPIFFS, "/icono.png", "image/png"); });
  server.on("/brazos.json", HTTP_GET, [](AsyncWebServerRequest *r){ r->send(SPIFFS, "/brazos.json", "application/json"); });

  server.on("/telemetria", HTTP_GET, [](AsyncWebServerRequest *request){
      String json = "[";
      for (int i = 0; i < totalEsclavosTabla; i++) {
          char macStr[18];
          snprintf(macStr, sizeof(macStr), "%02X:%02X:%02X:%02X:%02X:%02X",
                   tablaEsclavos[i].mac[0], tablaEsclavos[i].mac[1], tablaEsclavos[i].mac[2],
                   tablaEsclavos[i].mac[3], tablaEsclavos[i].mac[4], tablaEsclavos[i].mac[5]);
          
          bool online = (millis() - tablaEsclavos[i].ultimaActualizacion) < 5000; // Conectado si reportó hace < 5s
          
          json += "{\"mac\":\"" + String(macStr) + "\",";
          json += "\"mq2\":" + String(tablaEsclavos[i].mq2Valor) + ",";
          json += "\"mq9\":" + String(tablaEsclavos[i].mq9Valor) + ",";
          json += "\"mq7\":" + String(tablaEsclavos[i].mq7Valor) + ",";
          json += "\"temp\":" + String(tablaEsclavos[i].tempValor) + ",";
          json += "\"pres\":" + String(tablaEsclavos[i].presValor) + ",";
          json += "\"hum\":" + String(tablaEsclavos[i].humValor) + ",";
          json += "\"online\":" + String(online ? "true" : "false") + "}";
          if (i < totalEsclavosTabla - 1) json += ",";
      }
      json += "]";
      request->send(200, "application/json", json);
  });

  // Movimiento manual en tiempo real desde la HMI
  server.on("/mover", HTTP_GET, [](AsyncWebServerRequest *request){
      if (request->hasParam("mac") && request->hasParam("s1")) {
          stringToMac(request->getParam("mac")->value(), broadcastAddress);
          asegurarPeer(broadcastAddress);

          txData.tipo = 1; // Modo manual
          txData.nombre[0] = '\0';
          for(int i=0; i<7; i++){
            String param = "s" + String(i+1);
            if (request->hasParam(param)) {
              txData.servos[i] = request->getParam(param)->value().toInt();
            } else {
              txData.servos[i] = 90; // Valor neutro
            }
          }
          
          esp_now_send(broadcastAddress, (uint8_t *) &txData, sizeof(txData));
          request->send(200, "text/plain", "Manual OK");
      } else {
          request->send(400);
      }
  });

  // Guardar secuencia localmente y enviarla de golpe a TODOS los esclavos registrados
  server.on("/guardar", HTTP_POST, [](AsyncWebServerRequest *r){}, NULL, 
    [](AsyncWebServerRequest *r, uint8_t *data, size_t len, size_t index, size_t total){
      JsonDocument doc;
      deserializeJson(doc, data);
      
      String nombre = doc["nombre"].as<String>();
      nombre.trim();
      String path = "/" + nombre + ".json"; 
  
      // 1. Guardar localmente en el Master
      File f = SPIFFS.open(path, FILE_WRITE);
      if(f) {
          serializeJson(doc, f);
          f.close();
          Serial.println("💾 Guardado local en Master: " + path);
      }

      // 2. TRANSMISIÓN GLOBAL: Leer brazos.json y enviar a cada MAC guardada
      File fBrazos = SPIFFS.open("/brazos.json", "r");
      if (fBrazos) {
          JsonDocument listaBrazos;
          deserializeJson(listaBrazos, fBrazos);
          fBrazos.close();

          JsonArray brazosArray = listaBrazos.as<JsonArray>();
          JsonArray pasos = doc["pasos"];
          int totalPasos = pasos.size();

          // Iteramos sobre cada brazo de la lista
          for (JsonObject brazo : brazosArray) {
              String targetMacStr = brazo["mac"].as<String>();
              String nombreBrazo = brazo["nombre"].as<String>();
              
              uint8_t targetMac[6];
              stringToMac(targetMacStr, targetMac);
              asegurarPeer(targetMac);

              Serial.printf("🚀 Enviando rutina '%s' (%d pasos) al brazo: %s [%s]\n", 
                            nombre.c_str(), totalPasos, nombreBrazo.c_str(), targetMacStr.c_str());

              // Transferimos paso a paso al brazo actual
              for(int p = 0; p < totalPasos; p++) {
                  txData.tipo = 2; // Sincronización de rutina
                  strncpy(txData.nombre, nombre.c_str(), sizeof(txData.nombre));
                  txData.pasoIndex = p;
                  txData.totalPasos = totalPasos;
                  
                  for(int s = 0; s < 7; s++) {
                      if (s < pasos[p].size()) {
                          txData.servos[s] = pasos[p][s];
                      } else {
                          txData.servos[s] = 90;
                      }
                  }
                  
                  esp_now_send(targetMac, (uint8_t *) &txData, sizeof(txData));
                  delay(45); // Tiempo prudente para que el esclavo lo escriba en su flash sin saturarse
              }
          }
      } else {
          Serial.println("⚠️ No se pudo abrir brazos.json para la sincronización global.");
      }
      
      r->send(200);
  });

  server.on("/registrar-brazo", HTTP_POST, [](AsyncWebServerRequest *r){}, NULL, 
    [](AsyncWebServerRequest *r, uint8_t *data, size_t len, size_t index, size_t total){
      JsonDocument doc;
      deserializeJson(doc, data);
      File fRead = SPIFFS.open("/brazos.json", "r");
      JsonDocument lista;
      if(fRead) { deserializeJson(lista, fRead); fRead.close(); }
      lista.add(doc);
      File fWrite = SPIFFS.open("/brazos.json", "w");
      serializeJson(lista, fWrite);
      fWrite.close();
      r->send(200);
  });

  server.on("/eliminar-brazo", HTTP_GET, [](AsyncWebServerRequest *request){
      if (request->hasParam("mac")) {
          String mac = request->getParam("mac")->value();
          mac.trim();
          File fRead = SPIFFS.open("/brazos.json", "r");
          JsonDocument lista;
          bool encontrado = false;
          if (fRead) {
              deserializeJson(lista, fRead);
              fRead.close();
              
              JsonDocument nuevaLista;
              JsonArray arr = nuevaLista.to<JsonArray>();
              JsonArray viejoArr = lista.as<JsonArray>();
              for (JsonObject b : viejoArr) {
                  String bMac = b["mac"].as<String>();
                  if (bMac.equalsIgnoreCase(mac)) {
                      encontrado = true;
                  } else {
                      arr.add(b);
                  }
              }
              if (encontrado) {
                  File fWrite = SPIFFS.open("/brazos.json", "w");
                  serializeJson(nuevaLista, fWrite);
                  fWrite.close();
                  Serial.println("🗑️ Brazo eliminado de brazos.json: " + mac);
              }
          }
          if (encontrado) {
              request->send(200, "text/plain", "OK");
          } else {
              request->send(404, "text/plain", "No encontrado");
          }
      } else {
          request->send(400, "text/plain", "Falta MAC");
      }
  });

  // Enviar configuración OTA de servos y canales (tipo = 7) al esclavo
  server.on("/configurar-brazo", HTTP_GET, [](AsyncWebServerRequest *request){
      if (request->hasParam("mac") && request->hasParam("cantidad")) {
          stringToMac(request->getParam("mac")->value(), broadcastAddress);
          asegurarPeer(broadcastAddress);

          struct_message txConfig;
          txConfig.tipo = 7; // Configuración de canales y articulaciones
          strncpy(txConfig.nombre, "CONFIG", sizeof(txConfig.nombre));
          txConfig.pasoIndex = request->getParam("cantidad")->value().toInt(); // Cantidad de articulaciones
          txConfig.totalPasos = 0;
          
          for(int i=0; i<7; i++){
            String param = "c" + String(i+1);
            if (request->hasParam(param)) {
              txConfig.servos[i] = request->getParam(param)->value().toInt();
            } else {
              txConfig.servos[i] = i; // Por defecto canal i
            }
          }
          
          esp_now_send(broadcastAddress, (uint8_t *) &txConfig, sizeof(txConfig));
          request->send(200, "text/plain", "Config Sent");
      } else {
          request->send(400);
      }
  });

  // Enviar orden de REPRODUCIR al esclavo seleccionado en la HMI
  server.on("/reproducir", HTTP_GET, [](AsyncWebServerRequest *request){
      if(request->hasParam("archivo") && request->hasParam("mac")){
          String archivo = request->getParam("archivo")->value();
          archivo.trim();
          
          stringToMac(request->getParam("mac")->value(), broadcastAddress);
          asegurarPeer(broadcastAddress);
          
          txData.tipo = 3; // Orden de inicio autónomo
          strncpy(txData.nombre, archivo.c_str(), sizeof(txData.nombre));
          
          esp_now_send(broadcastAddress, (uint8_t *) &txData, sizeof(txData));
          Serial.println("▶️ Comando 'Reproducir' enviado para rutina: " + archivo);
          request->send(200, "text/plain", "Play Enviado");
      }
  });

  // Enviar orden de DETENER al esclavo seleccionado en la HMI
  server.on("/detener", HTTP_GET, [](AsyncWebServerRequest *request){
      if(request->hasParam("mac")) {
          stringToMac(request->getParam("mac")->value(), broadcastAddress);
          asegurarPeer(broadcastAddress);
          
          txData.tipo = 4; // Orden de detención inmediata
          esp_now_send(broadcastAddress, (uint8_t *) &txData, sizeof(txData));
          
          Serial.println("⏹️ Comando 'Detener' enviado.");
          request->send(200, "text/plain", "Stop Enviado");
      } else {
          request->send(400);
      }
  });

  // Parada de Emergencia General: Detiene TODOS los brazos en brazos.json
  server.on("/detener-todos", HTTP_GET, [](AsyncWebServerRequest *request){
      File fBrazos = SPIFFS.open("/brazos.json", "r");
      if (fBrazos) {
          JsonDocument listaBrazos;
          deserializeJson(listaBrazos, fBrazos);
          fBrazos.close();

          JsonArray brazosArray = listaBrazos.as<JsonArray>();
          
          for (JsonObject brazo : brazosArray) {
              String targetMacStr = brazo["mac"].as<String>();
              uint8_t targetMac[6];
              stringToMac(targetMacStr, targetMac);
              asegurarPeer(targetMac);

              struct_message txStop;
              txStop.tipo = 4; // Orden de detención inmediata
              txStop.nombre[0] = '\0';
              txStop.pasoIndex = 0;
              txStop.totalPasos = 0;
              memset(txStop.servos, 0, sizeof(txStop.servos));

              esp_now_send(targetMac, (uint8_t *) &txStop, sizeof(txStop));
              delay(15); // Breve espera para evitar colisiones en la transmisión
          }
          Serial.println("🚨 PARADA DE EMERGENCIA ENVIADA A TODOS LOS BRAZOS");
          request->send(200, "text/plain", "Emergency Stop Sent");
      } else {
          request->send(500, "text/plain", "No se pudo leer brazos.json");
      }
  });

  server.on("/listar", HTTP_GET, [](AsyncWebServerRequest *request){
    String out = "[";
    File root = SPIFFS.open("/");
    File f = root.openNextFile();
    while(f){
        String n = String(f.name());
        if(n.startsWith("/")) n = n.substring(1);
        if(n.endsWith(".json") && n != "brazos.json") {
            String nombreLimpio = n;
            nombreLimpio.replace(".json", "");
            out += "\"" + nombreLimpio + "\",";
        }
        f = root.openNextFile();
    }
    if(out.length() > 1) out.remove(out.length()-1);
    out += "]";
    request->send(200, "application/json", out);
  });

  server.on("/eliminar", HTTP_DELETE, [](AsyncWebServerRequest *request){
      if(request->hasParam("nombre")){
          String nombre = request->getParam("nombre")->value();
          nombre.trim();
          String path = "/" + nombre + ".json";
          bool borradoMaster = false;

          // 1. Eliminar localmente en el Master
          if(SPIFFS.exists(path)){
              SPIFFS.remove(path);
              Serial.println("🗑️ Rutina eliminada localmente en Master: " + path);
              borradoMaster = true;
          }

          // 2. TRANSMISIÓN GLOBAL DE ELIMINACIÓN: Leer brazos.json y enviar la orden de borrar a cada esclavo
          File fBrazos = SPIFFS.open("/brazos.json", "r");
          if (fBrazos) {
              JsonDocument listaBrazos;
              deserializeJson(listaBrazos, fBrazos);
              fBrazos.close();

              JsonArray brazosArray = listaBrazos.as<JsonArray>();
              
              for (JsonObject brazo : brazosArray) {
                  String targetMacStr = brazo["mac"].as<String>();
                  uint8_t targetMac[6];
                  stringToMac(targetMacStr, targetMac);
                  asegurarPeer(targetMac);

                  struct_message txDelete;
                  txDelete.tipo = 6; // Orden de eliminación de rutina
                  strncpy(txDelete.nombre, nombre.c_str(), sizeof(txDelete.nombre));
                  txDelete.pasoIndex = 0;
                  txDelete.totalPasos = 0;
                  memset(txDelete.servos, 0, sizeof(txDelete.servos));

                  esp_now_send(targetMac, (uint8_t *) &txDelete, sizeof(txDelete));
                  delay(15); // Breve espera para no colapsar la transmisión
              }
              Serial.println("🗑️ Comando de eliminación (tipo = 6) enviado a todos los brazos.");
          }

          if (borradoMaster) {
              request->send(200, "text/plain", "OK");
          } else {
              request->send(404, "text/plain", "No encontrado en Master, pero comando enviado");
          }
      } else {
          request->send(400);
      }
  });

  server.begin();
  Serial.println("🏁 Maestro con Despacho Global Operativo.");
}

void loop() {}