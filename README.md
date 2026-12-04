# Oficina Agentes Vehicle

Una oficina de agentes con el mapa de una **ITV**: cada sesión de **Claude Code** que tengas abierta aparece como un inspector que se mueve por las líneas de inspección según lo que esté haciendo, en directo. Cuando cierras la ventana, los muñequitos se quedan flotando en una esquina de la pantalla contándote qué hacen.

Además calcula cuántos tokens has gastado y **cuánto te habría costado por la API** de Anthropic (con la suscripción no lo pagas; es solo una referencia), y lo guarda día a día.

## Requisitos

- **Windows 10/11**
- **[Node.js](https://nodejs.org)** (versión LTS)
- **[Claude Code](https://docs.anthropic.com/en/docs/claude-code)** instalado y funcionando

## Instalar y abrir

1. Descarga el proyecto: botón verde **Code → Download ZIP** y descomprímelo donde quieras (o `git clone`).
2. Doble clic en **`Iniciar Oficina.cmd`**.
   - La primera vez instala lo necesario (tarda un par de minutos y necesita internet).
   - Las siguientes veces se abre al momento.
3. Abre (o sigue usando) Claude Code: los agentes aparecen solos entrando por la derecha del mapa.

> Si Windows muestra **«Windows protegió su PC»** al abrir `Iniciar Oficina.cmd` (pasa con archivos descargados de internet), pulsa **Más información → Ejecutar de todas formas**. También puedes hacer clic derecho en el ZIP → Propiedades → marcar **Desbloquear** antes de descomprimirlo.

> Al arrancar, la oficina añade unos **hooks** a `~/.claude/settings.json` para que Claude Code le avise de lo que hace (envía los avisos a `http://localhost:47821/hook`, es decir, a tu propio ordenador). No modifica nada más, no aprueba ni bloquea nada y no gasta tokens. Antes de tocar el archivo guarda una copia en `~/.claude/settings.backup-oficina-agentes-vehicle.json`.

## Cómo se usa

### El mapa
Los coches entran por la derecha y cada línea va de derecha a izquierda:

| Puesto | Dónde | Qué está haciendo el agente |
|---|---|---|
| **Gases** | el ordenador | comandos, web, conectores, lanzar subagentes… |
| **Frenómetro** | rodillos + consola | editar o escribir archivos |
| **Holguras** | el foso | leer o buscar en archivos |
| **Descanso** | delante del edificio | ha terminado y espera tu mensaje |

- 1.er agente → **Línea 1**, 2.º → **Línea 2**, si hay más → línea de **pesados** (la de abajo). Los subagentes trabajan en la línea de su agente principal.
- Bocadillos: `•••` pensando · **¡Permiso!** te está pidiendo permiso · **Error** · **✔ Listo**.
- **Personajes**: clic en un muñeco (o en su retrato del panel) para elegir otro entre más de 50. Se recuerda por proyecto.
- Pestaña **Gasto**: hoy, 7 días, 30 días, total, gráfico y desglose por modelo y proyecto.

### Muñequitos en segundo plano
- **Cerrar (X)** o **minimizar** la ventana → la oficina sigue funcionando y los muñequitos se quedan flotando abajo a la derecha, siempre encima, con lo que hace cada uno y sus gestos.
- **Arrastra** los muñequitos para moverlos donde quieras. **Doble clic** → vuelve a abrir la oficina.
- **Clic derecho** en los muñequitos o en el icono de la bandeja (junto al reloj) → abrir, ocultar muñequitos o **salir**.

### Cerrar del todo
Clic derecho en el icono de la bandeja (o en los muñequitos) → **Salir de Oficina Agentes Vehicle**, o `Ctrl+Q` con la ventana abierta.

## Desinstalar

1. Cierra la oficina del todo (ver arriba).
2. Quita los hooks de Claude Code: abre una terminal en la carpeta del proyecto y ejecuta
   ```
   npm run quitar-hooks
   ```
3. Borra la carpeta del proyecto y, si quieres, la de datos: `%USERPROFILE%\.oficina-agentes-vehicle`.

## Créditos y avisos

- Los sprites de `assets/sprites/` proceden del proyecto [StarNet](https://github.com/androoAGI/starnet). Muchos representan personajes o personas cuyos derechos pertenecen a sus respectivos dueños. Se incluyen solo para uso personal y sin fines comerciales; si eres titular de alguno y quieres que se retire, abre un *issue*.
- Proyecto personal, sin relación con Anthropic. «Claude» y «Claude Code» son marcas de Anthropic.

## Para curiosos

- Datos y ajustes: `%USERPROFILE%\.oficina-agentes-vehicle\` (`settings.json` = personaje de cada proyecto, `history.json` = historial de gasto, `oficina.log`).
- También se ve en el navegador mientras está abierta: <http://127.0.0.1:3030>
- Precios de la API en `server/pricing.js`. Posiciones del mapa en `ui/layout.js` (tecla **C** en la app para ver los caminos y coordenadas).
- `npm test` ejecuta las pruebas y `npm run demo` mete agentes de prueba para ver la oficina en acción.

```
main.js              ventana de escritorio (Electron), modo muñequitos y bandeja
server/core.js       servidor de hooks (47821) + interfaz (3030)
server/agents.js     estados de los agentes a partir de los hooks
server/usage.js      tokens y coste, con memoria persistente
server/pricing.js    precios de la API
ui/                  mapa animado, panel, muñequitos y gestos
assets/              mapa y personajes
scripts/             quitar-hooks
```
