# Paso a ventas: columnas de monday

Qué escribe el workflow de n8n (`integrations/n8n/lead-handoff.json`) en la cuenta de monday de Arzuman Brothers cuando un rep registra un resultado que crea lead. La estructura se leyó de los tableros el 2026-11-27, solo en modo lectura. Las decisiones las confirmó el equipo ese mismo día.

## Deals: tablero "Design | Build" (`9964253906`)

| ID | Título | Tipo | Valor que se escribe |
|---|---|---|---|
| `name` | Nombre | name | El Name de la propiedad en la app (su dirección) |
| `deal_stage` | Deal Stage | status | "Deal Qualification" |
| `deal_contact` | Related Contact | board_relation → Contacts | El item del contacto, encontrado o creado |
| `dropdown_mkxxjfd1` | Lead Source (D) | dropdown | "Cold Call" |
| `dropdown_mm89gb6s` | Lead Source Name | dropdown | El nombre del rep. Si todavía no es una opción de la columna, se agrega |
| `date_mm153xqx` | Date Created | date | La fecha del envío, en hora del Pacífico |
| `lookup_mkvc6fmq` | Location | mirror | No se escribe: refleja la Property Location del contacto relacionado |
| (update) | — | — | El aviso "New Inquiry \| Cold Call — Call Outreach app", con la dirección, el teléfono y las notas |

El tablero de Deals no tiene una columna de dirección propia donde se pueda escribir. La dirección llega por el contacto, al que pertenece Location, y además va completa en el update.

## Contactos: tablero "Contacts - CRM" (`9964254211`)

Estos valores se escriben **solo cuando el contacto se crea**. Un contacto que ya existe se reutiliza tal como está, aunque esté relacionado con otra propiedad: solo se crea el deal nuevo y se relaciona con él.

| ID | Título | Tipo | Valor que se escribe |
|---|---|---|---|
| `name` | Nombre | name | El nombre completo del contacto |
| `text_mkw92gy5` | First Name | text | El nombre |
| `text_mkw91tsd` | Last Name | text | El apellido |
| `status` | Contact Type | status | "Design/Build" |
| `contact_phone` | Phone | phone | El primer teléfono válido, en formato E.164 y con país US |
| `contact_email` | Email | email | El correo, si tiene |
| `text_mkwfaezg` | Property Location | text | La dirección completa de la propiedad |
| `location_mkvcjtj0` | Location | location | No se toca: monday pide coordenadas |
| `color_mkwf1qty` | Lead Source | status | No se toca. También tiene la opción "Design/Build", pero se acordó usar Contact Type |

## Búsquedas antes de crear

- **Deal:** se busca un item en Deals cuyo nombre coincida con el de la propiedad, comparado de forma normalizada:
  - sin mayúsculas, sin puntuación y sin espacios dobles;
  - con las abreviaturas unificadas: St/Street, Ave/Avenue, Dr/Drive, Pl/Place, Rd/Road y Blvd/Boulevard.

  En monday el nombre suele traer la ciudad y el código postal ("123 Main St, Altadena, CA 91001"), mientras que la app usa solo la calle. Por eso también cuenta como el mismo deal cuando coincide la parte antes de la primera coma. Si existe, no se crea nada.
- **Contacto:** se busca primero por teléfono, comparando los últimos 10 dígitos, porque monday los guarda como `13105550142`, `3105550142` o `+13105550142`. Después se busca por correo y, solo si el contacto no tiene ni teléfono ni correo, por nombre.
