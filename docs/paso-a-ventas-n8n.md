# Paso a ventas: activar el workflow de n8n

Esta guía lleva los leads de la app a monday a través del n8n de Arzuman Brothers (n8n.arzumanbrothers.com). Las reglas están en la sección 12 de `docs/reglas-call-outreach.md` y las columnas en `docs/paso-a-ventas-columnas-monday.md`.

## 1. Importar el workflow

1. En n8n, abre **Workflows → Import from File** y elige `integrations/n8n/lead-handoff.json`. Se crea como "Call Outreach: lead to monday deal", inactivo.
2. **Credencial de monday:** el archivo no trae credenciales.
   - Abre los cinco nodos que empiezan con "monday:": find deal, find contact, create contact, create deal y add update.
   - En cada uno, en **Credential for monday.com API**, elige la credencial de monday de Arzuman Brothers. Si no existe, crea una de tipo **monday.com API** con un token de una cuenta que pueda leer y escribir los tableros Deals (`9964253906`) y Contacts (`9964254211`).
3. **Secreto compartido:**
   - Genera un valor largo y aleatorio, por ejemplo con `openssl rand -hex 32`.
   - Abre el nodo **Check request** y reemplaza `PASTE_THE_SHARED_SECRET_HERE` por ese valor, en la línea `const SECRET = ...`.
   - Mientras ese texto siga ahí, el workflow rechaza todo con 401.
4. Guarda el workflow y actívalo con **Active**.
5. **URL:** abre el nodo **Lead from the app** y copia la **Production URL**. Termina en `/webhook/call-outreach-lead`.

## 2. Configurar la app

En el servidor, en `~/outreach/.env`, agrega estas variables (no van en el repo):

```
N8N_LEAD_WEBHOOK_URL=<la Production URL del paso 1.5>
N8N_LEAD_WEBHOOK_SECRET=<el mismo secreto del paso 1.3>
APP_URL=https://outreach.arzumanbrothers.com
```

- `APP_URL` sirve para el enlace a la ficha del contacto que llega en el update.
- Opcional: `HANDOFF_RETRY_MS` define la espera antes del primer reintento, en milisegundos. Por defecto son 30000; cada reintento espera el doble que el anterior.

Después reinicia el contenedor: `cd ~/outreach && docker-compose up -d`.

Mientras `N8N_LEAD_WEBHOOK_URL` no esté configurada, cada lead queda como "Not sent" en Hand-offs to sales y se puede enviar con Retry cuando ya esté.

## 3. Probar con dry_run

Con `dry_run: true`, el workflow hace las búsquedas en monday pero no crea ni cambia nada. Responde lo que habría hecho: crear o reutilizar el contacto, el deal con sus columnas y el texto del update.

1. Genera el envío de un contacto de prueba. El script lee la base y no envía nada:

   ```
   npm run handoff:payload -- <ID del contacto> > lead.json
   ```

   Para la segunda propiedad de un dueño, usa `<ID>@<propiedad>`. Usa un contacto de prueba, porque el envío lleva sus datos personales.
2. Envíalo con `dry_run`:

   ```
   curl -s -X POST "$N8N_LEAD_WEBHOOK_URL" \
     -H "Content-Type: application/json" -H "X-Webhook-Secret: $N8N_LEAD_WEBHOOK_SECRET" \
     --data @<(jq '.dry_run = true' lead.json)
   ```

3. Revisa la respuesta:
   - `{"status":"dry_run", ...}` describe lo que se crearía.
   - `{"status":"skipped","deal_id":...}` significa que ese deal ya existe.
   - `{"status":"error","step":...}` dice el paso que falló.
4. Para la prueba real, repite el envío sin `dry_run`, una sola vez. La respuesta es `{"status":"created","deal_id","contact_id"}`. Si después ese contacto se guarda como lead en la app, no se crea otro deal.

## 4. Dónde ver los envíos

En **Outreach Manager → Hand-offs to sales**, la columna monday muestra el estado de cada lead: Sending, Deal created, Already in monday o Not sent, con el número del deal o el error.

- Los que fallaron después de los 3 reintentos tienen un botón **Retry**, y arriba de la tabla aparece un aviso con cuántos faltan.
- También tienen Retry los que se quedaron pendientes más de 10 minutos, por ejemplo si el servidor se reinició a mitad de un reintento.
- La página monday sync se quitó el 2026-12-01; su enlace lleva a Hand-offs to sales.

En n8n, **Executions** guarda cada ejecución con los datos de cada paso.
