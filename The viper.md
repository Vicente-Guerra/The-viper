# The Viper 

The Viper es una solución de automatización robótica diseñada para intervenir en las etapas críticas del proceso de refinación de petróleo y otros entornos industriales peligrosos. Su objetivo principal es proteger la integridad física de los operadores frente a atmósferas con gases tóxicos, ácidos y temperaturas extremas, delegando las tareas de riesgo a un sistema mecatrónico autónomo.

El sistema funciona bajo una arquitectura descentralizada Maestro-Esclavo, comunicándose mediante el protocolo inalámbrico de baja latencia ESP-NOW.

---

![logo](logo.png)

## 🛠️ Componentes de Hardware

El proyecto utiliza un conjunto específico de componentes electrónicos y materiales estructurales para su funcionamiento:

*   **Microcontroladores**: 2 x ESP32 (uno para el Maestro y otro para el Esclavo).
*   **Actuadores Principales**: 4 x Servomotores MG995 de **180°** para las articulaciones principales.
*   **Actuador Secundario**: 1 x Servomotor MG90 de **180°** para la pinza superior.
*   **Control de Motores**: 1 x Módulo PCA9685 operando por I2C.
*   **Sensores de Gas**: 1 x Sensor MQ-2 incluido físicamente en el prototipo. El sistema también soporta nativamente sensores MQ-9 y MQ-7.
*   **Sensores Ambientales (Opcionales)**: Soporte nativo I2C para sensores AHT20 (Temperatura/Humedad) y BMP280 (Presión).
*   **Gestión de Energía**: 2 x Reguladores de voltaje LM2596.
*   **Alimentación**: 4 x Baterías 18650 junto con 2 portapilas.
*   **Control Manual de Respaldo**: 5 x Potenciómetros para calibración física.
*   **Estructura Mecánica**: Impresa en 3D utilizando filamento PETG, seleccionado por su alta resistencia mecánica y térmica.
*   **Otros Insumos**: Arandelas metálicas, placas perforadas, cables de cobre, espadines y tornillos (algunos cortados a medida).

---

## 🏗️ Ensamblaje y Arquitectura

El armado del sistema se divide en dos bloques principales (Maestro y Esclavo) y su montaje físico:

1.  **Impresión y Estructura:** Todas las piezas estructurales deben ser impresas en PETG para asegurar la durabilidad en ambientes exigentes. Las piezas se unen mediante tornillería ajustada a medida.
2.  **Nodo Esclavo (Brazo):** El ESP32 esclavo se conecta vía I2C al módulo PCA9685, el cual distribuye las señales PWM a los 5 servomotores físicos. Los sensores de gas (MQ) se conectan a los pines analógicos (33, 32, 34) para el monitoreo del entorno.
3.  **Nodo Maestro (Centro de Control):** Un segundo ESP32 actúa como servidor web asíncrono y almacena en su memoria SPIFFS los archivos de la interfaz gráfica (HTML, CSS, JS) y recursos como el logo de la pestaña `icono.png`.
4.  **Alimentación Eléctrica:** Se utilizan las baterías 18650 reguladas por los módulos LM2596 para separar la alimentación lógica (ESP32) de la alimentación de potencia (Servomotores), evitando caídas de tensión.

---

## Instalacion

El archivo **Master.ino** se le va a subir a una de las ESP32 junto con la carpeta **data**, esa ESP32 se covertiria en el servidor

El archivo **Esclavo.ino** este archivo se subiria a la otra ESP32, que seria el brazo o a las ESP32 que quieran usar como brazos (MAXIMO 10 BRAZOS!!)

## 💻 Uso y Operación (HMI)

El sistema se controla enteramente desde una Interfaz Hombre-Máquina (HMI) accesible vía Web, la cual ofrece un panel de control interactivo.

![interfaz](interfaz.jpeg)

### 1. Sincronización de un Brazo
*   Conéctate a la red WiFi del Maestro (SSID: `The_Viper_Net`, Password: `12345678`).
*   Abre el navegador e ingresa a la IP del servidor. El HMI cargará automáticamente y mostrará el `icono.png` en la pestaña del navegador.
*   Haz clic en el botón **+** en la cabecera para registrar un nuevo brazo.
*   Ingresa el nombre y la dirección MAC exacta del ESP32 esclavo (ej. `00:70:07:E5:F1:38`), define el número de articulaciones y los sensores conectados. El Maestro enviará la configuración de canales (OTA) al esclavo instantáneamente.

### 2. Control Manual Integrado
*   Selecciona un eje tocando el gráfico interactivo 2D del brazo (Base, Hombro, Codo, Muñeca, Pinza).
*   Utiliza los botones **-** y **+** para mover la articulación grado por grado, o mantenlos presionados para un movimiento fluido continuo en tiempo real.

### 3. Automatización de Rutinas
*   Mueve el brazo a la posición deseada y haz clic en **Capturar Paso**.
*   Repite esto para todos los movimientos de la tarea y asigna un nombre a la rutina en el cuadro de texto.
*   Haz clic en **Guardar en Memoria**. La rutina se guardará en formato JSON en el Maestro y se transferirá al Esclavo para su ejecución local.
*   Desde el panel, puedes seleccionar la rutina guardada y presionar **Reproducir** o **Detener** según sea necesario.

### 4. Protocolo de Seguridad y Telemetría
*   El HMI muestra en tiempo real los valores ambientales de los sensores instalados en el brazo.
*   **Mitigación Activa:** Si los sensores detectan niveles críticos de gas (lectura ADC > 1000), el brazo interrumpe su rutina y se mueve automáticamente a una posición de seguridad para evitar colisiones.
*   **Parada de Emergencia (E-STOP):** La interfaz incluye un botón global de emergencia que detiene de manera instantánea todos los brazos robóticos registrados en la red. Las alertas generadas se almacenan en la pestaña "Reporte de Incidentes".

### Brazos usados
*   **Brazo uno:** Fue el primer brazo echo, el prototipo para hacer el segundo brazo con un solo sensor MQ-2 (el cable suelto es porque no llegaba a el driver de los servomotores)

![brazo1](brazo1.gif)

*   **Brazo dos:** Seria ya la version final, contando con sensore MQ-9, MQ-2 y un sensor de temperatura

![brazo2](brazo2.jpeg)
