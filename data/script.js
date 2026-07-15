// --- VARIABLES GLOBALES ---
let servos = [90, 90, 90, 90, 0];
const nombres = ["Base", "Hombro", "Codo", "Muñeca", "Pinza"];
let parteActiva = 1;
let articulaciones = [];
let pasos = [];
let reproduciendo = false;
let secuenciaSeleccionada = "";
let incidentesLog = JSON.parse(localStorage.getItem('incidentesLog')) || [];
let contadorNoLeidos = 0;
let brazosEnAlerta = {}; // Evitar duplicar alertas por segundo
let canvas, ctx;
const imgBrazo = new Image();
const imgColoreada = document.createElement('canvas');

// --- INICIO DE LA APLICACIÓN ---
window.onload = function () {
    canvas = document.getElementById('canvasBrazo');
    if (canvas) {
        ctx = canvas.getContext('2d');
        canvas.width = 400;
        canvas.height = 450;

        // Cargamos la imagen
        imgBrazo.src = 'brazo.png';

        // Eventos de entrada
        canvas.addEventListener('click', manejarInput);
        canvas.addEventListener('touchstart', (e) => {
            e.preventDefault();
            manejarInput(e.touches[0]);
        });

        actualizarBiblioteca();
        cargarBrazos();

        // Inicializar badge de incidentes
        actualizarBadgeIncidentes();

        // Iniciar telemetría periódica de los sensores de gas MQ (cada 500ms)
        setInterval(actualizarTelemetria, 500);
    } else {
        console.error("No se encontró 'canvasBrazo'");
    }
};

// Se ejecuta cuando la imagen carga
imgBrazo.onload = function () {
    procesarImagenVerde();
    dibujar();
};

// --- PROCESAMIENTO DE COLOR ---
function procesarImagenVerde() {
    imgColoreada.width = imgBrazo.width;
    imgColoreada.height = imgBrazo.height;
    const ctxCol = imgColoreada.getContext('2d');
    ctxCol.drawImage(imgBrazo, 0, 0);

    let imageData = ctxCol.getImageData(0, 0, imgColoreada.width, imgColoreada.height);
    let data = imageData.data;

    for (let i = 0; i < data.length; i += 4) {
        // Si el píxel es negro (o casi negro)
        if (data[i] < 100 && data[i + 1] < 100 && data[i + 2] < 100 && data[i + 3] > 0) {
            data[i] = 50;      // R: 0
            data[i + 1] = 100; // G: 255
            data[i + 2] = 50; // B: 
        }
    }
    ctxCol.putImageData(imageData, 0, 0);
}

// --- RESOLUCIÓN DE COORDENADAS DINÁMICAS ---
function obtenerCoordenada(nombre, index, total) {
    const coordsMap = {
        "base": { x: 187, y: 310 },
        "hombro": { x: 187, y: 233 },
        "antebrazo": { x: 140, y: 128 },
        "codo": { x: 110, y: 167 },
        "rotacion": { x: 218, y: 72 },
        "muñeca": { x: 170, y: 89 },
        "pinza": { x: 267, y: 56 },
        "garra": { x: 267, y: 56 }
    };

    const nombreLimpio = nombre.toLowerCase().trim();
    if (coordsMap[nombreLimpio]) {
        return coordsMap[nombreLimpio];
    }

    // Si no está predefinido, interpolamos sobre el esqueleto del brazo
    const puntosClave = [
        { x: 187, y: 310 }, // Base
        { x: 187, y: 233 }, // Hombro
        { x: 110, y: 167 }, // Codo
        { x: 170, y: 89 },  // Muñeca
        { x: 267, y: 56 }   // Pinza/Garra
    ];

    if (total <= 1) return puntosClave[0];

    const t = (index / (total - 1)) * (puntosClave.length - 1);
    const idxBajo = Math.floor(t);
    const idxAlto = Math.ceil(t);
    if (idxBajo === idxAlto) {
        return puntosClave[idxBajo];
    }
    const frac = t - idxBajo;
    const x = puntosClave[idxBajo].x + (puntosClave[idxAlto].x - puntosClave[idxBajo].x) * frac;
    const y = puntosClave[idxBajo].y + (puntosClave[idxAlto].y - puntosClave[idxBajo].y) * frac;
    return { x: Math.round(x), y: Math.round(y) };
}

// --- DIBUJO ---
function dibujar() {
    if (!ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    // Dibujamos la versión ya procesada en verde
    ctx.drawImage(imgColoreada, 50, 20, 300, 350);

    // Generar articulaciones de forma dinámica
    articulaciones = nombres.map((nombre, i) => obtenerCoordenada(nombre, i, nombres.length));

    // Dibujar los indicadores para todas las articulaciones
    articulaciones.forEach((p, i) => {
        if (parteActiva === i) {
            ctx.shadowBlur = 15;
            ctx.shadowColor = "#ff4d4d";
            ctx.fillStyle = "#ff4d4d";
            ctx.beginPath();
            ctx.arc(p.x, p.y, 14, 0, Math.PI * 2);
            ctx.fill();
            ctx.strokeStyle = "white";
            ctx.lineWidth = 2;
            ctx.stroke();
            ctx.shadowBlur = 0;
        } else {
            // Círculo sutil interactivo para guiar al usuario
            ctx.fillStyle = "rgba(0, 255, 149, 0.4)";
            ctx.beginPath();
            ctx.arc(p.x, p.y, 8, 0, Math.PI * 2);
            ctx.fill();
            ctx.strokeStyle = "rgba(255, 255, 255, 0.6)";
            ctx.lineWidth = 1.5;
            ctx.stroke();
        }
    });
}

// --- LÓGICA DE CONTROL ---
function manejarInput(e) {
    const rect = canvas.getBoundingClientRect();

    // Calcular escala dinámica por redimensionamiento responsivo o pantallas Retina/High-DPI
    const scaleX = canvas.width / rect.width;
    const scaleY = canvas.height / rect.height;

    const x = (e.clientX - rect.left) * scaleX;
    const y = (e.clientY - rect.top) * scaleY;

    articulaciones.forEach((p, i) => {
        let distancia = Math.sqrt((x - p.x) ** 2 + (y - p.y) ** 2);
        if (distancia < 25) {
            parteActiva = i;
            document.getElementById('parte-nombre').innerText = nombres[i];
            document.getElementById('grado-txt').innerText = servos[i];
            dibujar();
        }
    });
}

let intervaloGrados = null;
let timeoutGrados = null;

function cambiarGrados(valor) {
    // Si el valor es 0, detener cualquier temporizador o intervalo activo
    if (valor === 0) {
        if (timeoutGrados) { clearTimeout(timeoutGrados); timeoutGrados = null; }
        if (intervaloGrados) { clearInterval(intervaloGrados); intervaloGrados = null; }
        return;
    }

    if (parteActiva < 0) return;

    // Limpiar temporizadores previos para evitar duplicados
    if (timeoutGrados) { clearTimeout(timeoutGrados); timeoutGrados = null; }
    if (intervaloGrados) { clearInterval(intervaloGrados); intervaloGrados = null; }

    // 1. Ajustar inmediatamente un grado (ideal para clics rápidos simples)
    ajustarGrados(valor);

    // 2. Esperar 250ms y comenzar a incrementar/decrementar continuamente si sigue presionado
    timeoutGrados = setTimeout(() => {
        intervaloGrados = setInterval(() => {
            ajustarGrados(valor);
        }, 50); // Cada 50ms cambia 1 grado, ofreciendo fluidez máxima
    }, 250);
}

function ajustarGrados(valor) {
    let nuevo = servos[parteActiva] + valor;
    if (nuevo >= 0 && nuevo <= 180) {
        servos[parteActiva] = nuevo;
        const gradoTxt = document.getElementById('grado-txt');
        if (gradoTxt) gradoTxt.innerText = nuevo;
        dibujar();
        enviarMovimiento();
    }
}

let ultimoEnvioMovimiento = 0;
let pendienteEnvio = null;

async function enviarMovimiento() {
    const ahora = Date.now();
    const tiempoTranscurrido = ahora - ultimoEnvioMovimiento;
    const intervaloMinimo = 120; // Enviar como máximo cada 120ms para no saturar el chip ESP32

    if (tiempoTranscurrido >= intervaloMinimo) {
        // Enviar inmediatamente
        ejecutarFetchMovimiento();
    } else {
        // Programar envío de la posición más actualizada si el usuario se detiene
        if (pendienteEnvio) {
            clearTimeout(pendienteEnvio);
        }
        pendienteEnvio = setTimeout(() => {
            ejecutarFetchMovimiento();
            pendienteEnvio = null;
        }, intervaloMinimo - tiempoTranscurrido);
    }
}

async function ejecutarFetchMovimiento() {
    ultimoEnvioMovimiento = Date.now();
    const mac = document.getElementById('select-brazo').value;
    if (!mac) return;

    // Rellenar con 90 (neutro) los joints que no existan para mantener compatibilidad C++
    const s = [90, 90, 90, 90, 90, 90, 90];
    for (let i = 0; i < 7; i++) {
        if (i < servos.length) {
            s[i] = servos[i];
        }
    }

    const url = `/mover?mac=${mac}&s1=${s[0]}&s2=${s[1]}&s3=${s[2]}&s4=${s[3]}&s5=${s[4]}&s6=${s[5]}&s7=${s[6]}`;
    fetch(url).catch(err => console.log("Modo local: Sin ESP32"));
}

// --- GESTIÓN DE SECUENCIAS ---
async function capturarPaso() {
    pasos.push([...servos]);
    alert("Posición capturada (" + pasos.length + " pasos)");
}

async function guardarSecuencia() {
    let nombre = document.getElementById('sec-name').value.trim();
    if (!nombre) return alert("Escribe un nombre válido");

    // Asegurar compatibilidad de 7 servos rellenando las articulaciones faltantes si las hay
    const pasosNormalizados = pasos.map(p => {
        const pNorm = [90, 90, 90, 90, 90, 90, 90];
        for (let i = 0; i < p.length; i++) {
            pNorm[i] = p[i];
        }
        return pNorm;
    });

    await fetch('/guardar', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ nombre: nombre, pasos: pasosNormalizados })
    });

    pasos = [];
    document.getElementById('sec-name').value = "";
    actualizarBiblioteca();
}

async function actualizarBiblioteca() {
    try {
        const res = await fetch('/listar');
        const data = await res.json();
        const lista = document.getElementById('lista-secuencias');
        lista.innerHTML = data.map(s => `
            <div class="item-sec" onclick="seleccionarSecuencia('${s}')" id="item-${s}">
                <span>${s}</span>
            </div>
        `).join('');
    } catch (e) { console.log("Error cargando biblioteca"); }
}

function seleccionarSecuencia(nombre) {
    // Guardamos el nombre tal cual (ya viene sin .json desde el Arduino)
    secuenciaSeleccionada = nombre;

    // Actualizamos el campo de texto para que el usuario vea qué eligió
    const inputNombre = document.getElementById('sec-name');
    if (inputNombre) inputNombre.value = nombre;

    // Quitamos la clase 'active' de todos los elementos
    document.querySelectorAll('.item-sec').forEach(el => el.classList.remove('active'));

    // Buscamos el elemento por su ID. 
    // Usamos CSS.escape por si el nombre de la secuencia tiene espacios o números al inicio
    const elemento = document.getElementById(`item-${nombre}`);
    if (elemento) {
        elemento.classList.add('active');
    }
}

function toggleSecuencia() {
    if (!secuenciaSeleccionada) return alert("Selecciona una secuencia");
    const btn = document.getElementById('btn-play');
    const mac = document.getElementById('select-brazo').value; // Captura la MAC activa

    if (!reproduciendo) {
        fetch(`/reproducir?archivo=${secuenciaSeleccionada}&mac=${mac}`);
        reproduciendo = true;
        btn.innerHTML = "⏹ Detener";
    } else {
        // MODIFICACIÓN: Pasamos la MAC para detener solo a ese esclavo
        fetch(`/detener?mac=${mac}`);
        reproduciendo = false;
        btn.innerHTML = "▶ Reproducir";
    }
}

async function eliminarSecuenciaSeleccionada() {
    let nombre = secuenciaSeleccionada.replace(".json", "");
    if (!nombre || !confirm(`¿Eliminar "${nombre}"?`)) return;

    const res = await fetch(`/eliminar?nombre=${encodeURIComponent(nombre)}`, { method: 'DELETE' });
    if (res.ok) actualizarBiblioteca();
}

let brazosRegistrados = [];

async function cargarBrazos() {
    try {
        const res = await fetch('/brazos.json');
        brazosRegistrados = await res.json();

        // Migración dinámica en memoria de mediciones heredadas
        brazosRegistrados.forEach(b => {
            if (b.mediciones) {
                // Solo intervendrá si encuentra el string antiguo "gas" genérico
                if (b.mediciones.includes("gas")) {
                    b.mediciones = b.mediciones.filter(m => m !== "gas");


                    if (!b.mediciones.includes("gas2")) b.mediciones.push("gas2");
                    if (!b.mediciones.includes("gas9")) b.mediciones.push("gas9");
                    if (!b.mediciones.includes("gas7")) b.mediciones.push("gas7");
                }
            }
        });

        const select = document.getElementById('select-brazo');
        if (select) {
            select.innerHTML = brazosRegistrados.map(b => `<option value="${b.mac}">${b.nombre}</option>`).join('');
        }
        // Configurar la HMI de acuerdo con el brazo seleccionado por defecto
        actualizarInterfazBrazoActivo();
    } catch (e) {
        console.log("Crea un brazos.json en SPIFFS");
    }
}

function actualizarInterfazBrazoActivo() {
    const select = document.getElementById('select-brazo');
    if (!select) return;
    const mac = select.value;
    if (!mac) {
        const txtParte = document.getElementById('parte-nombre');
        const txtGrado = document.getElementById('grado-txt');
        if (txtParte) txtParte.innerText = "Sin Brazo Activo";
        if (txtGrado) txtGrado.innerText = "---";

        const contenedor = document.getElementById('contenedor-sensores');
        if (contenedor) {
            contenedor.innerHTML = `
                <div class="sensor-box" style="text-align: center; padding: 30px 20px;">
                    <div style="color: #666; font-size: 0.9rem; margin-bottom: 15px;">🔌 No se han registrado brazos robóticos en el Master</div>
                    <button onclick="abrirModalRegistrarBrazo()" class="btn-action save" style="padding: 8px 16px; font-size: 0.85rem;">Registrar Nuevo Brazo</button>
                </div>
            `;
        }
        return;
    }
    const brazo = brazosRegistrados.find(b => b.mac.toUpperCase() === mac.toUpperCase());
    if (!brazo) return;

    // Si tiene configuración de servos
    if (brazo.cantidad && brazo.servos && brazo.servos.length > 0) {
        nombres.length = 0;
        brazo.servos.forEach(s => nombres.push(s.nombre));

        // Ajustar el array local de servos
        servos = new Array(brazo.cantidad).fill(90);
        if (brazo.cantidad === 5) {
            servos[4] = 0; // Pinza inicia en 0 por compatibilidad
        }
    } else {
        // Fallback para brazos antiguos sin configuración dinámica (5 estándar)
        nombres.length = 0;
        nombres.push("Base", "Hombro", "Codo", "Muñeca", "Pinza");
        servos = [90, 90, 90, 90, 0];
    }

    // Resetear el eje activo seleccionado
    parteActiva = 0;
    const txtParte = document.getElementById('parte-nombre');
    const txtGrado = document.getElementById('grado-txt');
    if (txtParte) txtParte.innerText = nombres[parteActiva] || "Selecciona un eje";
    if (txtGrado) txtGrado.innerText = servos[parteActiva] || "90";

    // Generar dinámicamente las tarjetas de sensores seleccionadas para este brazo
    const mediciones = brazo.mediciones || ["gas2", "gas9", "gas7"];
    const contenedor = document.getElementById('contenedor-sensores');
    if (contenedor) {
        contenedor.innerHTML = mediciones.map(v => {
            let titulo = "";
            let unidad = "";
            if (v === "gas2") {
                titulo = "SENSOR DE GAS (MQ-2)";
                unidad = "ADC";
            } else if (v === "gas9") {
                titulo = "SENSOR DE GAS (MQ-9)";
                unidad = "ADC";
            } else if (v === "gas7") {
                titulo = "SENSOR DE GAS (MQ-7)";
                unidad = "ADC";
            } else if (v === "temp") {
                titulo = "TEMPERATURA AMBIENTE";
                unidad = "°C";
            } else if (v === "pres") {
                titulo = "PRESIÓN ATMOSFÉRICA";
                unidad = "hPa";
            } else if (v === "hum") {
                titulo = "HUMEDAD RELATIVA";
                unidad = "% HR";
            }
            return `
                <div class="sensor-box" id="sensor-box-${v}">
                    <div class="sensor-header">
                        <span class="sensor-title">${titulo}</span>
                        <span id="sensor-status-${v}" class="status-badge disconnect">SIN CONEXIÓN</span>
                    </div>
                    <div class="sensor-body">
                        <div class="sensor-graphic">
                            <div id="sensor-bar-${v}" class="sensor-bar" style="width: 0%"></div>
                        </div>
                        <div class="sensor-values">
                            <span class="sensor-lbl">Lectura Actual:</span>
                            <span class="sensor-val"><span id="sensor-txt-val-${v}">---</span> <small>${unidad}</small></span>
                        </div>
                    </div>
                </div>
            `;
        }).join('');
    }

    dibujar();

    // Enviar configuración OTA al esclavo para despertar el envío de telemetría por ESP-NOW
    const cantidad = brazo.cantidad || 5;
    const servosConfig = brazo.servos || Array.from({ length: cantidad }, (_, i) => ({ canal: i }));
    let queryParams = `mac=${brazo.mac}&cantidad=${cantidad}`;
    for (let i = 0; i < 7; i++) {
        let canal = (i < servosConfig.length) ? servosConfig[i].canal : i;
        queryParams += `&c${i + 1}=${canal}`;
    }
    fetch(`/configurar-brazo?${queryParams}`).catch(e => console.log("Error al sincronizar configuración OTA:", e));
}

// --- FUNCIONES GESTIÓN DE BRAZOS (MODALES) ---

function abrirModalRegistrarBrazo() {
    const form = document.getElementById('form-registrar-brazo');
    if (form) form.reset();

    // Forzar generación de campos para el valor por defecto (5 articulaciones)
    const selectCant = document.getElementById('reg-cantidad');
    if (selectCant) selectCant.value = "5";
    generarCamposArticulaciones();

    const modal = document.getElementById('registro-brazo-modal');
    if (modal) modal.classList.remove('hidden');
}

function cerrarModalRegistrarBrazo() {
    const modal = document.getElementById('registro-brazo-modal');
    if (modal) modal.classList.add('hidden');
}

function generarCamposArticulaciones() {
    const selectCant = document.getElementById('reg-cantidad');
    const container = document.getElementById('reg-articulaciones-container');
    if (!selectCant || !container) return;

    const cantidad = parseInt(selectCant.value) || 5;
    container.innerHTML = "";

    let nombresDefecto = [];
    if (cantidad === 5) {
        nombresDefecto = ["Base", "Hombro", "Codo", "Muñeca", "Garra"];
    } else if (cantidad === 7) {
        nombresDefecto = ["Base", "Hombro", "Codo", "Antebrazo", "Muñeca", "Rotacion", "Garra"];
    } else {
        const predef = ["Base", "Hombro", "Codo", "Antebrazo", "Muñeca", "Rotacion", "Garra"];
        for (let i = 0; i < cantidad; i++) {
            nombresDefecto.push(predef[i] || `Eje ${i + 1}`);
        }
    }

    for (let i = 0; i < cantidad; i++) {
        const nombreDef = nombresDefecto[i] || `Eje ${i + 1}`;

        const row = document.createElement('div');
        row.className = "joint-row";

        const label = document.createElement('label');
        label.innerText = `Eje ${i + 1}:`;

        // Select de partes predefinidas
        const selectPart = document.createElement('select');
        selectPart.className = "joint-part-select";

        const partesPredefinidas = ["Base", "Hombro", "Codo", "Antebrazo", "Muñeca", "Rotacion", "Garra", "Personalizar"];
        partesPredefinidas.forEach(p => {
            const opt = document.createElement('option');
            opt.value = p;
            opt.innerText = p === "Personalizado" ? "Personalizado..." : p;

            // Seleccionar por defecto la parte según la posición o fallback
            if (p === nombreDef || (nombreDef === "Pinza" && p === "Garra") || (nombreDef === "Garra" && p === "Garra")) {
                opt.selected = true;
            }
            selectPart.appendChild(opt);
        });

        // Input de texto para nombre personalizado (oculto por defecto si es parte estándar)
        const inputName = document.createElement('input');
        inputName.type = "text";
        inputName.id = `joint-custom-name-${i}`;
        inputName.className = "joint-name";
        inputName.placeholder = `Nombre del eje ${i + 1}`;

        const isDefaultPreset = ["Base", "Hombro", "Codo", "Antebrazo", "Muñeca", "Rotacion", "Garra"].includes(nombreDef);
        if (isDefaultPreset) {
            inputName.value = nombreDef;
            inputName.style.display = "none";
            inputName.required = false;
            if (nombreDef === "Pinza") {
                selectPart.value = "Garra";
            } else {
                selectPart.value = nombreDef;
            }
        } else {
            inputName.value = nombreDef;
            inputName.style.display = "inline-block";
            inputName.required = true;
            selectPart.value = "Personalizado";
        }

        selectPart.onchange = function () {
            if (selectPart.value === "Personalizado") {
                inputName.style.display = "inline-block";
                inputName.value = "";
                inputName.required = true;
                inputName.focus();
            } else {
                inputName.style.display = "none";
                inputName.value = selectPart.value;
                inputName.required = false;
            }
        };

        const selectChan = document.createElement('select');
        selectChan.className = "joint-channel";

        for (let c = 0; c <= 15; c++) {
            const opt = document.createElement('option');
            opt.value = c;
            opt.innerText = `Canal ${c}`;
            if (c === i) opt.selected = true;
            selectChan.appendChild(opt);
        }

        row.appendChild(label);
        row.appendChild(selectPart);
        row.appendChild(inputName);
        row.appendChild(selectChan);
        container.appendChild(row);
    }
}

async function guardarNuevoBrazo(event) {
    event.preventDefault();

    const nombre = document.getElementById('reg-nombre').value.trim();
    let mac = document.getElementById('reg-mac').value.trim().toUpperCase();

    if (!nombre) {
        mostrarNotif("Registro Cancelado", "El nombre del brazo no puede estar vacío.", "danger");
        return;
    }

    const macRegex = /^([0-9A-Fa-f]{2}[:-]){5}([0-9A-Fa-f]{2})$/;
    if (!macRegex.test(mac)) {
        mostrarNotif("Formato MAC Inválido", "El formato de la dirección MAC no es válido. Debe ser similar a: 00:70:07:E5:F1:38", "danger");
        return;
    }

    const selectCant = document.getElementById('reg-cantidad');
    const cantidad = parseInt(selectCant.value) || 5;

    const servosConfig = [];
    const jointNames = document.querySelectorAll('.joint-name');
    const jointChannels = document.querySelectorAll('.joint-channel');

    for (let i = 0; i < cantidad; i++) {
        const sNombre = jointNames[i].value.trim() || `Eje ${i + 1}`;
        const sCanal = parseInt(jointChannels[i].value);
        servosConfig.push({ nombre: sNombre, canal: sCanal });
    }

    const mediciones = [];
    if (document.getElementById('sensor-gas2').checked) mediciones.push("gas2");
    if (document.getElementById('sensor-gas9').checked) mediciones.push("gas9");
    if (document.getElementById('sensor-gas7').checked) mediciones.push("gas7");
    if (document.getElementById('sensor-temp').checked) mediciones.push("temp");
    if (document.getElementById('sensor-pres').checked) mediciones.push("pres");
    if (document.getElementById('sensor-hum').checked) mediciones.push("hum");

    if (mediciones.length === 0) {
        mostrarNotif("Aviso de Seguridad", "No seleccionaste ninguna variable. Se asignará por defecto: Monitoreo de Gas (MQ-2, MQ-9 y MQ-7).", "warning");
        mediciones.push("gas2");
        mediciones.push("gas9");
        mediciones.push("gas7");
    }

    const nuevoBrazo = {
        nombre: nombre,
        mac: mac,
        cantidad: cantidad,
        servos: servosConfig,
        mediciones: mediciones
    };

    try {
        const res = await fetch('/registrar-brazo', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(nuevoBrazo)
        });

        if (res.ok) {
            cerrarModalRegistrarBrazo();
            mostrarNotif("Registro Exitoso", `¡Brazo "${nombre}" registrado con éxito en el Master!`, "success");

            let queryParams = `mac=${mac}&cantidad=${cantidad}`;
            for (let i = 0; i < 7; i++) {
                let canal = (i < servosConfig.length) ? servosConfig[i].canal : i;
                queryParams += `&c${i + 1}=${canal}`;
            }
            await fetch(`/configurar-brazo?${queryParams}`).catch(e => console.log("Configuración OTA enviada"));

            cargarBrazos();
        } else {
            mostrarNotif("Error de Registro", "Error en el servidor al intentar registrar el brazo.", "danger");
        }
    } catch (e) {
        console.error("Error al registrar brazo:", e);
        mostrarNotif("Error de Conexión", "No se pudo comunicar con el ESP32 Master.", "danger");
    }
}

// --- ELIMINACIÓN DE BRAZO ACTIVO ---

function eliminarBrazoActivo() {
    const select = document.getElementById('select-brazo');
    if (!select || !select.value) {
        mostrarNotif("Sin Brazo Activo", "No hay ningún brazo seleccionado para eliminar.", "warning");
        return;
    }

    const mac = select.value;
    const brazo = brazosRegistrados.find(b => b.mac.toUpperCase() === mac.toUpperCase());
    if (!brazo) return;

    const lblNombre = document.getElementById('delete-brazo-nombre');
    if (lblNombre) lblNombre.innerText = brazo.nombre;

    const modal = document.getElementById('delete-confirm-modal');
    if (modal) modal.classList.remove('hidden');
}

function cerrarModalEliminar() {
    const modal = document.getElementById('delete-confirm-modal');
    if (modal) modal.classList.add('hidden');
}

async function confirmarEliminarBrazo() {
    const select = document.getElementById('select-brazo');
    if (!select || !select.value) return;

    const mac = select.value;
    const brazo = brazosRegistrados.find(b => b.mac.toUpperCase() === mac.toUpperCase());
    const nombre = brazo ? brazo.nombre : mac;

    try {
        // Enviar orden de detención inmediata para seguridad antes de eliminar
        await fetch(`/detener?mac=${encodeURIComponent(mac)}`).catch(e => console.log("Error al enviar detención:", e));

        // Proceder con la eliminación del registro del brazo en el Master
        const res = await fetch(`/eliminar-brazo?mac=${encodeURIComponent(mac)}`);
        cerrarModalEliminar();

        if (res.ok) {
            mostrarNotif("Brazo Detenido y Eliminado", `El brazo "${nombre}" ha sido detenido y eliminado del sistema de forma persistente.`, "success");
            cargarBrazos();
        } else {
            mostrarNotif("Error de Servidor", "No se pudo eliminar el brazo del Master.", "danger");
        }
    } catch (e) {
        console.error("Error al eliminar brazo:", e);
        mostrarNotif("Error de Conexión", "No se pudo comunicar con el ESP32 Master.", "danger");
    }
}

// --- NOTIFICACIONES MODALES PERSONALIZADAS ---

function mostrarNotif(titulo, mensaje, tipo = "success") {
    const modal = document.getElementById('notif-modal');
    const hTitulo = document.getElementById('notif-titulo');
    const pMensaje = document.getElementById('notif-mensaje');
    const header = document.getElementById('notif-header');

    if (!modal || !hTitulo || !pMensaje) {
        alert(`${titulo}\n\n${mensaje}`);
        return;
    }

    hTitulo.innerText = titulo;
    pMensaje.innerText = mensaje;

    header.className = "modal-header";
    if (tipo === "danger") {
        header.classList.add("header-danger");
    } else if (tipo === "warning") {
        header.style.borderBottom = "1px solid #ffb300";
        hTitulo.style.color = "#ffb300";
        hTitulo.style.textShadow = "0 0 8px rgba(255, 179, 0, 0.4)";
    } else {
        header.style.borderBottom = "1px solid #00ff95";
        hTitulo.style.color = "#00ff95";
        hTitulo.style.textShadow = "0 0 8px rgba(0, 255, 149, 0.4)";
    }

    modal.classList.remove('hidden');
}

function cerrarModalNotif() {
    const modal = document.getElementById('notif-modal');
    if (modal) modal.classList.add('hidden');
}

// --- ACTUALIZACIÓN DE TELEMETRÍA MULTI-SENSOR DINÁMICA ---
async function actualizarTelemetria() {
    const select = document.getElementById('select-brazo');
    if (!select) return;

    const macSeleccionada = select.value;
    if (!macSeleccionada) {
        resetHUDDisconnected();
        return;
    }

    try {
        const res = await fetch('/telemetria');
        if (!res.ok) throw new Error("Servidor no responde");
        const data = await res.json();

        // Buscar el esclavo activo por su MAC (comparación insensible)
        const esclavo = data.find(e => e.mac.toUpperCase() === macSeleccionada.toUpperCase());
        const brazo = brazosRegistrados.find(b => b.mac.toUpperCase() === macSeleccionada.toUpperCase());
        const mediciones = (brazo && brazo.mediciones) ? brazo.mediciones : ["gas2", "gas9", "gas7"];

        if (esclavo && esclavo.online) {
            mediciones.forEach(v => {
                const badge = document.getElementById(`sensor-status-${v}`);
                const bar = document.getElementById(`sensor-bar-${v}`);
                const txtVal = document.getElementById(`sensor-txt-val-${v}`);
                const valContainer = txtVal ? txtVal.parentElement : null;

                if (badge) {
                    badge.innerText = "ONLINE";
                    badge.className = "status-badge online";
                }

                let rawVal = 0;
                let porcentaje = 0;
                let isCritical = false;
                let isWarning = false;

                if (v === "gas2") {
                    rawVal = esclavo.mq2 || 0;
                    porcentaje = Math.min((rawVal / 4095) * 100, 100);
                    isCritical = rawVal > 1000;
                    isWarning = rawVal > 400 && rawVal <= 1000;
                } else if (v === "gas9") {
                    rawVal = esclavo.mq9 || 0;
                    porcentaje = Math.min((rawVal / 4095) * 100, 100);
                    isCritical = rawVal > 1000;
                    isWarning = rawVal > 400 && rawVal <= 1000;
                } else if (v === "gas7") {
                    rawVal = esclavo.mq7 || 0;
                    porcentaje = Math.min((rawVal / 4095) * 100, 100);
                    isCritical = rawVal > 1000;
                    isWarning = rawVal > 400 && rawVal <= 1000;
                } else if (v === "temp") {
                    rawVal = esclavo.temp || 0;
                    porcentaje = Math.max(0, Math.min((rawVal / 50) * 100, 100));
                    isCritical = rawVal > 40; // Mayor a 40°C es crítico
                    isWarning = rawVal > 32 && rawVal <= 40;
                } else if (v === "pres") {
                    rawVal = esclavo.pres || 0;
                    let pMin = 950, pMax = 1050;
                    porcentaje = Math.max(0, Math.min(((rawVal - pMin) / (pMax - pMin)) * 100, 100));
                    isCritical = rawVal > 1030 || rawVal < 970; // Presiones extremas
                    isWarning = (rawVal > 1020 && rawVal <= 1030) || (rawVal >= 970 && rawVal < 980);
                } else if (v === "hum") {
                    rawVal = esclavo.hum || 0;
                    porcentaje = Math.max(0, Math.min(rawVal, 100));
                    isCritical = rawVal > 80 || rawVal < 20; // Alta condensación o sequedad extrema
                    isWarning = (rawVal > 70 && rawVal <= 80) || (rawVal >= 20 && rawVal < 30);
                }

                if (txtVal) txtVal.innerText = rawVal;
                if (bar) {
                    bar.style.width = porcentaje + "%";
                    bar.className = "sensor-bar"; // reset
                    if (isCritical) {
                        bar.classList.add("danger");
                    } else if (isWarning) {
                        bar.classList.add("warning");
                    } else {
                        bar.classList.add("safe");
                    }
                }
                if (valContainer) {
                    valContainer.className = "sensor-val";
                    if (isCritical) {
                        valContainer.classList.add("danger");
                    } else if (isWarning) {
                        valContainer.classList.add("warning");
                    } else {
                        valContainer.classList.add("safe");
                    }
                }

                // Si la variable entra en estado crítico, registramos el incidente y bloqueamos la reproducción
                if (isCritical) {
                    const logKey = `${macSeleccionada}-${v}`;
                    if (!brazosEnAlerta[logKey]) {
                        brazosEnAlerta[logKey] = true;

                        const now = new Date();
                        const horaFormateada = now.toLocaleDateString('es-ES') + ' ' + now.toLocaleTimeString('es-ES');
                        const nombreBrazo = obtenerNombreBrazo(macSeleccionada);

                        let descAlerta = "";
                        let valStr = "";
                        if (v === "gas2") {
                            descAlerta = "⚠️ DETENIDO: Fuga de gas (MQ-2)";
                            valStr = `${rawVal} ADC`;
                        } else if (v === "gas9") {
                            descAlerta = "⚠️ DETENIDO: Fuga de gas (MQ-9)";
                            valStr = `${rawVal} ADC`;
                        } else if (v === "gas7") {
                            descAlerta = "⚠️ DETENIDO: Fuga de gas (MQ-7)";
                            valStr = `${rawVal} ADC`;
                        } else if (v === "temp") {
                            descAlerta = "🌡️ CRÍTICO: Alta Temperatura";
                            valStr = `${rawVal} °C`;
                        } else if (v === "pres") {
                            descAlerta = "🎈 CRÍTICO: Presión fuera de rango";
                            valStr = `${rawVal} hPa`;
                        } else if (v === "hum") {
                            descAlerta = "💧 CRÍTICO: Humedad extrema";
                            valStr = `${rawVal} %`;
                        }

                        incidentesLog.unshift({
                            nombre: nombreBrazo,
                            mac: macSeleccionada,
                            valorGas: valStr, // Reutilizar campo para visualizar el valor del sensor
                            hora: horaFormateada,
                            estado: descAlerta
                        });

                        localStorage.setItem('incidentesLog', JSON.stringify(incidentesLog));
                        contadorNoLeidos++;
                        actualizarBadgeIncidentes();
                    }

                    // Detener la reproducción autónoma local preventivamente
                    const btnPlay = document.getElementById('btn-play');
                    if (reproduciendo && btnPlay) {
                        reproduciendo = false;
                        btnPlay.innerHTML = "▶ Reproducir";
                    }
                } else {
                    const logKey = `${macSeleccionada}-${v}`;
                    brazosEnAlerta[logKey] = false;
                }
            });

            // Ocultar o mostrar banner general de alerta crítica
            let hayCritico = mediciones.some(v => {
                let val = 0;
                if (v === "gas2") {
                    val = esclavo.mq2 || 0;
                    return val > 1000;
                } else if (v === "gas9") {
                    val = esclavo.mq9 || 0;
                    return val > 1000;
                } else if (v === "gas7") {
                    val = esclavo.mq7 || 0;
                    return val > 1000;
                } else if (v === "temp") {
                    val = esclavo.temp || 0;
                    return val > 40;
                } else if (v === "pres") {
                    val = esclavo.pres || 0;
                    return val > 1030 || val < 970;
                } else if (v === "hum") {
                    val = esclavo.hum || 0;
                    return val > 80 || val < 20;
                }
                return false;
            });

            const banner = document.getElementById('gas-alert-banner');
            if (banner) {
                if (hayCritico) {
                    banner.classList.remove("hidden");
                } else {
                    banner.classList.add("hidden");
                }
            }
        } else {
            resetHUDDisconnected(mediciones);
        }
    } catch (err) {
        console.log("Error consultando telemetría local:", err.message);
    }
}

function resetHUDDisconnected(mediciones = []) {
    const select = document.getElementById('select-brazo');
    if (!select) return;
    const macSeleccionada = select.value;
    const brazo = brazosRegistrados.find(b => b.mac.toUpperCase() === macSeleccionada.toUpperCase());
    const meds = (brazo && brazo.mediciones) ? brazo.mediciones : mediciones;

    meds.forEach(v => {
        const badge = document.getElementById(`sensor-status-${v}`);
        const bar = document.getElementById(`sensor-bar-${v}`);
        const txtVal = document.getElementById(`sensor-txt-val-${v}`);
        const valContainer = txtVal ? txtVal.parentElement : null;

        if (badge) {
            badge.innerText = "SIN CONEXIÓN";
            badge.className = "status-badge disconnect";
        }
        if (bar) {
            bar.style.width = "0%";
            bar.className = "sensor-bar";
        }
        if (txtVal) txtVal.innerText = "---";
        if (valContainer) valContainer.className = "sensor-val";
    });

    const banner = document.getElementById('gas-alert-banner');
    if (banner) banner.classList.add("hidden");
}

// --- PARADA DE EMERGENCIA GENERAL (TODOS LOS BRAZOS) ---
async function paradaEmergenciaTodos() {
    if (!confirm("🚨 ¿CONFIRMAR PARADA DE EMERGENCIA GENERAL?\n\nEsta acción enviará una orden de detención inmediata a TODOS los brazos registrados en la lista.")) return;

    try {
        const res = await fetch('/detener-todos');
        if (res.ok) {
            alert("🚨 Señal de parada de emergencia general enviada con éxito.");

            // Detener visualmente la reproducción en la interfaz local
            reproduciendo = false;
            const btnPlay = document.getElementById('btn-play');
            if (btnPlay) btnPlay.innerHTML = "▶ Reproducir";
        } else {
            alert("❌ Error al enviar la señal de detención general desde el Master.");
        }
    } catch (err) {
        console.error("Error en parada de emergencia:", err);
        alert("❌ Error de conexión: No se pudo comunicar con el Master.");
    }
}

// --- CONTROL DE PESTAÑAS DENTRO DE LA PROPIA PÁGINA HMI ---
function switchTab(tabId) {
    const btnControl = document.getElementById('tab-btn-control');
    const btnReportes = document.getElementById('tab-btn-reportes');
    const tabControl = document.getElementById('tab-control');
    const tabReportes = document.getElementById('tab-reportes');

    if (tabId === 'control') {
        if (btnControl) btnControl.classList.add('active');
        if (btnReportes) btnReportes.classList.remove('active');

        if (tabControl) tabControl.classList.remove('hidden');
        if (tabReportes) tabReportes.classList.add('hidden');
    } else if (tabId === 'reportes') {
        if (btnControl) btnControl.classList.remove('active');
        if (btnReportes) btnReportes.classList.add('active');

        if (tabControl) tabControl.classList.add('hidden');
        if (tabReportes) tabReportes.classList.remove('hidden');

        // Al entrar a reportes, limpiamos el contador de notificaciones no leídas
        contadorNoLeidos = 0;
        actualizarBadgeIncidentes();
        renderReportes();
    }
}

// --- ACTUALIZAR INDICADOR DE ALERTAS NO LEÍDAS ---
function actualizarBadgeIncidentes() {
    const badge = document.getElementById('incident-badge');
    if (!badge) return;
    if (contadorNoLeidos > 0) {
        badge.innerText = contadorNoLeidos;
        badge.classList.remove('hidden');
    } else {
        badge.classList.add('hidden');
    }
}

// --- OBTENER EL NOMBRE DEL BRAZO CORRESPONDIENTE A LA MAC ---
function obtenerNombreBrazo(mac) {
    const select = document.getElementById('select-brazo');
    if (!select) return "Brazo Robótico";
    const option = Array.from(select.options).find(opt => opt.value.toUpperCase() === mac.toUpperCase());
    return option ? option.text : "Brazo Robótico";
}

// --- RENDERIZAR TABLA DE HISTORIAL DE REPORTES ---
function renderReportes() {
    const tbody = document.getElementById('reportes-body');
    if (!tbody) return;

    if (incidentesLog.length === 0) {
        tbody.innerHTML = `
            <tr id="no-reports-row">
                <td colspan="5" class="empty-message">No se han registrado incidentes de seguridad. Todos los brazos operan en condiciones óptimas.</td>
            </tr>`;
        return;
    }

    tbody.innerHTML = incidentesLog.map(inc => `
        <tr>
            <td>🤖 <strong>${inc.nombre}</strong></td>
            <td class="mac-mono">${inc.mac}</td>
            <td class="gas-critical-val">${inc.valorGas}</td>
            <td>${inc.hora}</td>
            <td><span class="status-stopped">${inc.estado}</span></td>
        </tr>
    `).join('');
}

// --- LIMPIAR HISTORIAL DE INCIDENTES EN LOCALSTORAGE ---
function confirmarLimpiarReportes() {
    if (!confirm("🚨 ¿CONFIRMAR LIMPIEZA DE HISTORIAL?\n\nEsta acción borrará permanentemente todos los reportes de incidentes guardados en el navegador.")) return;
    incidentesLog = [];
    localStorage.removeItem('incidentesLog');
    contadorNoLeidos = 0;
    actualizarBadgeIncidentes();
    renderReportes();
}

// --- FUNCIONES PARA EL MODAL DE AYUDA ---
function abrirModalAyuda() {
    const modal = document.getElementById('help-modal');
    if (modal) {
        modal.classList.remove('hidden');
    }
}

function cerrarModalAyuda() {
    const modal = document.getElementById('help-modal');
    if (modal) {
        modal.classList.add('hidden');
    }
}

// Cerrar los modales al hacer clic fuera del contenido de los mismos
window.addEventListener('click', function (event) {
    const modalHelp = document.getElementById('help-modal');
    const modalReg = document.getElementById('registro-brazo-modal');
    const modalDel = document.getElementById('delete-confirm-modal');
    const modalNotif = document.getElementById('notif-modal');

    if (modalHelp && event.target === modalHelp) {
        modalHelp.classList.add('hidden');
    }
    if (modalReg && event.target === modalReg) {
        modalReg.classList.add('hidden');
    }
    if (modalDel && event.target === modalDel) {
        modalDel.classList.add('hidden');
    }
    if (modalNotif && event.target === modalNotif) {
        modalNotif.classList.add('hidden');
    }
});