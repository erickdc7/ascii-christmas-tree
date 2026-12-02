# Árbol de Navidad ASCII

Árbol de Navidad en 3D dibujado con caracteres ASCII que se construye pieza a pieza mientras cae la nieve. Hecho solo con HTML, CSS y JavaScript, sin dependencias ni paso de compilación.

**[Ver en vivo →](https://erickdc7.github.io/ascii-christmas-tree/)**

[![Árbol de Navidad dibujado con caracteres ASCII de colores, con estrella, esferas, regalos y nieve sobre fondo negro](assets/img/preview.jpg)](https://erickdc7.github.io/ascii-christmas-tree/)

## Cómo se ve la animación

1. Empieza a nevar sobre un fondo negro.
2. El árbol crece desde la punta: al principio es una masa redondeada de follaje que se va afilando hasta ser un cono, con un pequeño rebote al final.
3. Aparece el disco de nieve del suelo y después la estrella.
4. Los regalos brotan uno por uno: azul, naranja, morado, verde y el pequeño rojo.
5. La guirnalda roja con bordes dorados se enrolla en espiral de arriba abajo.
6. Las esferas (sobre todo naranjas, rojas y doradas) y algunas campanas aparecen de arriba abajo.
7. El árbol gira sin parar (una vuelta cada ~13 s) mientras los regalos y el suelo quedan quietos.

## Línea de tiempo

| Evento | Segundos | Detalle |
| --- | --- | --- |
| Nieve | 0.28 | aparece de golpe |
| Árbol | 0.31 → 2.51 | altura lineal hasta ~2.1 s y rebote de +3 %; el ancho va por detrás de la altura (ancho/alto 0.5 → 0.76) |
| Suelo | 1.80 → 2.55 | "pop" con ~10 % de rebote |
| Estrella | 2.71 → 3.56 | "pop" lento con ~4 % de rebote |
| Regalos | 3.46 / 4.21 / 5.02 / 5.85 / 6.62 | 0.4 s cada uno |
| Guirnalda | 3.72 → 5.17 | se dibuja de arriba abajo, 4.7 vueltas |
| Esferas | 6.50 → ~9.7 | el frente de llenado baja ~0.3 alturas/s |
| Giro | siempre | 0.49 rad/s, una vuelta cada ~13 s |

Otros detalles:

- **Celda de carácter**: proporción 1 : 1.67 (una fuente monoespaciada de 0.6 em con interlineado 1).
- **Caracteres**: en el follaje dominan los trazos finos (`| l ! / \ ( )`), y solo las zonas más iluminadas llevan glifos redondos o pesados (`c o e 0 $ S 8`). La nieve del suelo es casi toda `a e n o u`.
- **Colores de las esferas**: ~27 % naranja, ~28 % rojo, ~37 % dorado y ~8 % azul y rosa (contando también la guirnalda).

## Tarjeta de Navidad

Al hacer clic (o tocar) el árbol se abre una tarjeta navideña dibujada con caracteres ASCII: un letrero "FELIZ NAVIDAD", estrellas que titilan, una guirnalda y un mensaje corto. La animación sigue corriendo detrás. La tarjeta se cierra con un clic fuera de ella, con `[x]` o con `Esc`.

Con el teclado, la primera tecla `Tab` muestra el botón **[ abrir tarjeta de Navidad ]**.

La animación no tiene botones de repetir ni de pausa: siempre empieza desde el principio al cargar o recargar la página (`F5`). La tecla `G` activa o quita el brillo.

## Publicarlo con GitHub Pages

1. Sube el repositorio a GitHub:

   ```powershell
   git add .
   git commit -m "Árbol de Navidad ASCII"
   git branch -M main
   git remote add origin https://github.com/TU-USUARIO/ascii-christmas-tree.git
   git push -u origin main
   ```

2. En GitHub abre **Settings → Pages**.
3. En **Build and deployment**, elige **Source: Deploy from a branch**, rama `main` y carpeta `/ (root)`, y guarda.
4. Después de uno o dos minutos la página queda en `https://TU-USUARIO.github.io/ascii-christmas-tree/`.

También funciona abriendo `index.html` directamente en el navegador, porque los scripts no son módulos.

### Vista previa al compartir el enlace

`index.html` trae etiquetas Open Graph, así que al pegar el enlace en WhatsApp, Facebook, Telegram o X aparece la imagen `assets/img/preview.jpg` (1200 × 630, el árbol terminado) con el título **Merry Christmas** (el mismo de la pestaña) y una descripción. Esas etiquetas usan direcciones completas que apuntan a `https://erickdc7.github.io/ascii-christmas-tree/`; si cambia el usuario o el nombre del repositorio, actualiza `og:url` y `og:image`.

Algunas apps guardan la vista previa en caché: si cambias la imagen, puede tardar en verse la nueva.

## Cómo funciona

```
index.html                    la página (punto de entrada)
README.md
.nojekyll                     GitHub Pages sirve los archivos tal cual, sin Jekyll
assets/
  css/
    style.css                 fondo, capa de brillo y tarjeta
  js/                         se cargan en este orden, sin módulos ni compilación
    scene.js                  construye la nube de puntos 3D y la línea de tiempo
    renderer.js               proyecta los puntos a una cuadrícula de caracteres y la pinta
    card.js                   tarjeta de Navidad en ASCII (se abre al hacer clic en el árbol)
    main.js                   bucle de animación, tamaño de pantalla y clic en el árbol
  img/
    favicon.png               ícono de la pestaña: gorro de Santa con fondo transparente (64 × 64)
    apple-touch-icon.png      el mismo gorro sobre negro, para la pantalla de inicio del iPhone
    preview.jpg               imagen para la vista previa al compartir el enlace (1200 × 630)
```

- **Escena (`scene.js`)**: cada objeto es una nube de puntos con posición, normal, color y grupo de animación. El árbol son 8 pisos en forma de cono con ~560 "matas" de follaje encima; también hay tronco, estrella facetada, guirnalda tubular en espiral, ~116 esferas y campanas, cinco cajas de regalo con listón y moño, y un disco de nieve con relieve.
- **Animación**: cada grupo tiene un inicio, una duración y un tipo: crecer desde la punta (árbol), "pop" con rebote (suelo, estrella, regalos, esferas) o dibujarse a lo largo de un recorrido (guirnalda). Al crecer, las matas del árbol conservan parte de su tamaño y el perfil pasa de un "huevo" redondeado al cono.
- **Render (`renderer.js`)**:
  1. Proyecta los puntos con perspectiva a una cuadrícula de caracteres con z-buffer (el punto más cercano gana la celda).
  2. Rellena huecos de una celda.
  3. Calcula la luz (difusa + especular) y elige el carácter según el brillo, con una rampa por material (follaje `..::;!!ii|l|1()|l/\!|tj(f)1lrxcoea0$SB8@`, nieve `.,:;-~<>(){}ceounaQ0@`, estrella rellena de `$ 8 S @ 0`). La estrella es facetada y recibe la misma luz que el resto del árbol: en cada punta, la mitad que mira a la luz es dorada y la otra queda en sombra ámbar (sus celdas más oscuras tienen ~55 % del brillo de las más claras). Solo cambia el brillo, nunca el tono, así que no se vuelve amarillo limón.
  4. Detecta bordes por saltos de profundidad y los dibuja con `/ \ | _ -` según su orientación. El follaje no lleva contorno contra el fondo: su silueta es el borde irregular de las matas. La estrella lleva un contorno de un solo carácter (`/\` en la punta de arriba) y va rellena hasta la punta de cada brazo.
  5. Pinta toda la cuadrícula con WebGL en una sola llamada usando un atlas de glifos. Si no hay WebGL, usa texto de Canvas 2D.
- **Brillo**: una copia del lienzo a media resolución con `blur` y `mix-blend-mode: screen` da un resplandor suave, como el de una pantalla antigua.
- **Clic en el árbol**: el renderizador recuerda qué punto quedó dibujado en cada celda, así que un clic se traduce a la celda bajo el puntero y de ahí al objeto (follaje, estrella, guirnalda o esferas). El cielo, el suelo y los regalos no abren la tarjeta.
- **Rendimiento**: un fotograma cuesta unos 3–4 ms de CPU en una PC (unos 230 000 puntos). En pantallas de 120 Hz o más se dibuja un refresco sí y otro no (60–80 fps), y como la animación avanza según el tiempo real se ve igual con la mitad de trabajo. Si el navegador pierde el contexto de WebGL (pasa en celulares al cambiar de app), la página lo recupera sola sin recargar.
- La resolución de la cuadrícula y la densidad de puntos se ajustan al tamaño de la pantalla, así que también se ve bien en el celular. Con `prefers-reduced-motion` la animación empieza ya terminada, gira más despacio y la tarjeta aparece sin animación.

## Consola

Solo para desarrollo, desde la consola del navegador (no hay controles en la página):

```js
XM.seek(8)    // saltar al segundo 8 de la animación
XM.pause()    // pausar (XM.pause(false) para continuar)
XM.bench()    // milisegundos promedio por fotograma
XM.stats()    // modo de dibujo, número de puntos y tamaño de la cuadrícula
```
