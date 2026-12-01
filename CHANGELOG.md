# Cambios de Zinarix Studio

Lo nuevo de cada versión, para quien usa la app. El detalle técnico está en el historial de git.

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
