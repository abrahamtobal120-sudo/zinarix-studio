# Cambios de Varen Studio

Lo nuevo de cada versión, para quien usa la app. El detalle técnico está en el historial de git.

## 0.8.1 — 2026-12-10

### Tarea web

- **La IA hace tareas en la web por su cuenta** (menú **+** del chat, en modo Agente): le das un objetivo ("cotiza vuelos a Cancún", "llena este formulario") y en su pestaña del navegador arma un plan, busca, compara y llena formularios sin pedirte permiso en cada clic. Solo pregunta antes de pasos decisivos (comprar, pagar, enviar, publicar, borrar) y nunca escribe contraseñas ni tarjetas. Las capturas y los resultados quedan en **Documentos › Varen › Tareas web**.

### Varen en tu sistema

- **App predeterminada** (**Ajustes → App predeterminada**): Varen puede abrir tus archivos de código, imágenes, modelos 3D, videos, páginas web y enlaces de correo, y aparece en "Abrir con" del explorador.
- **Logo de cada carpeta** en la lista de chats: el de tu proyecto (`.zinarix/logo.*` o su ícono) en vez de la inicial.
- **Idioma de la interfaz**: más idiomas para los textos principales de la app.
- **Letras nuevas**: Inter para la interfaz y JetBrains Mono para el código.

### Modelos y extensiones

- **86 proveedores de IA** (antes 68) con modelos nuevos, y **"Auto" como modelo predeterminado** si quieres que elija el modelo de cada turno.
- **Extensiones más compatibles**: temas de íconos de archivos, atajos de teclado, validación de JSON y ajustes por lenguaje de las extensiones de VS Code; algunas traen su servidor de lenguaje (rust-analyzer, YAML).

### Hardware

- **ESP32 y ESP8266 por Wi-Fi**: actualiza la placa sin cable (OTA) y ve su monitor serie por la red, con un chat para cada placa.

### Arreglos

- **Renombrar en el Explorador**: el cuadro de nombre ya no se cierra al hacer clic dentro, también en carpetas abiertas.
- **Inicio más limpio** y nueve transiciones nuevas de la comunidad en el editor de video.
- Si la app se actualizó mientras estaba abierta, un panel que no carga ofrece **Reiniciar Varen** en vez de reintentar sin éxito.

## 0.8.0 — 2026-12-09

### Ahora se llama Varen Studio

- **Nombre y logo nuevos**: Zinarix Studio ahora es **Varen Studio**, con su "V" azul. Cambian la ventana, los menús, el ícono, los instaladores (`Varen-Studio-Setup-0.8.0.exe`…), el comando `varen-studio` y el sitio.
- **No pierdes nada al actualizar**: tus ajustes, chats, claves de IA y licencia siguen en la misma carpeta de antes, y tu clave Pro sigue funcionando.
- **Código cerrado**: Varen Studio ahora es software propietario (ver **Ayuda → Acerca de → Licencias**). Los programas de terceros que trae, como FFmpeg, conservan sus propias licencias.

### Inicio y Varen Remote

- **Progreso al iniciar**: mientras la app arranca ves qué está cargando.
- **Abrir carpetas desde Varen Remote**: desde el celular eliges una carpeta y se abre en la compu.
- **Varen Studio 3D**: el idioma también se pone en Blender 4.2.

## 0.7.1 — 2026-12-02

### Física de verdad en Juegos y en 3D

- **Zinarix Física**: un motor de física 3D propio, sin librerías (cajas de cualquier forma, esferas, cilindros, conos, tetraedros y cuerpos fijos), adaptado del proyecto libre [Fable 5 Physics Sandbox](https://github.com/l2icks0r/Fable5PhysicsSandbox) (licencia MIT).
- **Nueva plantilla de juego "Web · Física 3D"** (**Más → Juegos → Nuevo**, o pídeselo a la IA): un arenero donde sueltas figuras con el clic y las ves caer, rodar y apilarse. Tiene barras de gravedad, rebote y fricción, pausa, avance paso a paso y cámara lenta. La escena inicial está en `escena.json`, para que tú o la IA la cambien sin tocar el código. Funciona sin internet.
- **Estudio 3D → Física**: los objetos de la escena caen desde donde están, chocan, rebotan y se apilan, y el movimiento queda guardado como animación. Se ve en el editor, se renderiza con el visor o con Blender y se deshace con Ctrl+Z. La IA también puede hacerlo ("deja caer estas cajas sobre la mesa").
- **Nuevo juego sin conexión, "Torre de bloques"**: apila bloques que caen de una grúa sin que se te caiga la torre, con física real.

### Ver qué hace la IA

- **Avance**: mientras la IA trabaja, un recuadro en la respuesta cuenta cada tanto, en una frase sencilla, lo que lleva hecho y lo que hace ahora (se apaga en el menú "+" del chat o en **Ajustes → IA**).
- **Ver detalles de lo que hizo la IA**: al abrir un paso del agente ves los argumentos exactos que mandó, cuánto tardó, qué modelo lo hizo y el resultado completo, con botones para copiarlo todo.

### Respaldo

- **Ajustes → Respaldo**: exporta en un solo archivo cifrado tus chats, ajustes, cuentas y claves, e impórtalo en otra PC o después de reinstalar.
- **Reiniciar** cierra de verdad la app aunque esté en la bandeja, así abre la versión nueva.

## 0.7.0 — 2026-11-30

### Interfaz nueva

- Botones, menús, pestañas, listas, diálogos y avisos rehechos con un solo estilo, en todos los paneles y estudios.
- Diez temas revisados: el texto y los bordes tienen buen contraste en todos (claro, oscuro, Midnight, Dracula, Monokai, Nord, Solarized claro, GitHub claro y los dos de alto contraste).
- Cada panel dice qué pasa: **cargando**, **vacío** (con qué hacer) o **error** (con "Reintentar"), en vez de quedarse en blanco.
- La barra de título tiene los menús y una píldora con la carpeta, la rama y la paleta de comandos.
- Los paneles laterales se abren, se cierran y se agrandan con un botón.

### Animaciones

- Transiciones cortas al abrir paneles, diálogos y menús, y al cambiar de pestaña.
- Las respuestas del chat aparecen bloque a bloque sin saltos.
- Todo respeta **Reducir animaciones** (del sistema o de **Ajustes → Accesibilidad**): quedan solo fundidos breves.

### Accesibilidad

- Nueva sección **Ajustes → Accesibilidad**: tamaño del texto del 80 % al 200 %, alto contraste (o seguir al sistema), colores para daltonismo, anillo de foco grueso, objetivos grandes, atajos de una sola tecla y anuncios para el lector de pantalla.
- Todo se puede usar con el teclado: **F6** pasa de una zona a otra, **Alt+↑ / Alt+↓** recorre los mensajes del chat, **Alt+End** vuelve a la caja de mensaje y **Alt+A** lleva a la aprobación que espera el agente.
- Los diálogos atrapan el foco y lo devuelven al cerrarse; las tablas, gráficas, deslizadores y la línea de tiempo de Video tienen nombre y se leen con el lector de pantalla.
- En la caja del chat, si llegaste con Tab, **Shift+Tab** te saca de ella (después de escribir sigue cambiando de modo).

### Acerca de y modo desarrollador

- **Ajustes → Acerca de**: la versión exacta, el canal, el commit, la fecha y el sistema, con **Copiar detalle** para pegarlo al reportar un fallo, y **Buscar actualizaciones**.
- Pulsando 7 veces la versión se enciende el **modo desarrollador**: un panel con el estado de la app, el registro, el rendimiento, las peticiones de IA, funciones experimentales y herramientas de diagnóstico. Nunca muestra llaves ni contraseñas y no envía nada fuera de tu PC.

### Seguridad

- Las actualizaciones solo se instalan si su archivo está en la lista firmada de esa versión.
- Las pestañas del navegador que maneja una IA tienen sus propias cookies: tus inicios de sesión y las cookies importadas ya no le llegan al agente.
- El FFmpeg que va en los instaladores se comprueba con una suma fija.

### Arreglos

- Los avisos ya no aparecen sobre la barra de título, donde no se podían cerrar.
- La barra de grabación de Video ya no queda en la zona de arrastre de la ventana: sus botones responden al primer clic.
- El fondo oscuro de los diálogos ya no tapa la barra de título: un clic arriba cierra el diálogo en vez de arrastrar la ventana.
- Un enlace o un archivo soltado ya no puede reemplazar la ventana y hacer que parezca que se reinició.
- Uso, Móvil y SketchUp ya no se quedan cargando para siempre después de un fallo.
- Un fallo ya no se muestra como "no tienes proyectos" o "no hay nada": se dice qué falló y se puede reintentar.
- Si falla un área (un diálogo, Video Studio, la barra de estado), aparece un aviso con "Reintentar" en vez de desaparecer sin más.
- La paleta de comandos y "Abrir rápido" son diálogos de verdad: Tab no se escapa a la app de detrás.
- Los diálogos de Video y del estudio 3D atrapan el foco y lo devuelven al cerrarse.
