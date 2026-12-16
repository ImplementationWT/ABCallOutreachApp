# Tareas diarias: correos y revisión de monday

El workflow `integrations/n8n/daily-jobs.json` llama a la app (`POST /api/jobs`) a estas horas del Pacífico, de lunes a sábado:

| Hora | Tarea | Qué hace |
| --- | --- | --- |
| 7:30 AM | `lists` | Corre el reparto si todavía no corrió y envía a cada rep su lista |
| 7:00 PM | `summary` | Envía Calls Made, Connects y New Leads por rep y del equipo |
| Cada hora, de 5:00 AM a 7:00 PM | `monday` | Lee Deals y Active Leads (solo lectura) y saca de las listas a quien ya está ahí |

## Activarlo

1. Antes de desplegar, correr `npm run db:migrate` contra la base: las campañas con audiencias nuevas necesitan el validador nuevo.
2. En `~/outreach/.env`, agregar y reiniciar el contenedor:
   - `JOBS_SECRET`: un valor largo y aleatorio (`openssl rand -hex 32`).
   - `MONDAY_API_TOKEN`: un token que pueda leer los dos tableros.
   - `MONDAY_ACTIVE_LEADS_BOARD`: el id del tablero Active Leads.
3. En n8n, importar `daily-jobs.json`. En los tres nodos "App:", reemplazar `PASTE_THE_SHARED_SECRET_HERE` por `JOBS_SECRET`. En "Send email", poner el remitente y elegir la credencial SMTP.
4. En Users, escribir el correo de cada rep. En Global Assignment Rules, escribir quién recibe el resumen y encender los correos.
5. Activar el workflow.

## Volumen diario real

`npm run db:scale` muestra el valor actual y `npm run db:scale -- 1` deja 200 contactos por rep y 100 por "Request more". Hacerlo **después** de desplegar esta versión: con la anterior, repartir 200 por rep sobre miles de contactos bloquea la app durante muchos segundos.

Para que Lead Source Name lleve el nombre del rep, volver a importar también `lead-handoff.json` (`docs/paso-a-ventas-n8n.md`).

Si monday falla o los dos tableros llegan vacíos, no se cambia nada: nadie vuelve a las listas por un error.
