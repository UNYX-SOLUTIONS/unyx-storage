# Dataset ALTOSA — S07

Dataset local para la validación de calidad, compresión y rendimiento de UNYX Storage.

- **No versionado:** el contenido de las subcarpetas está ignorado por Git; solo este README y `../../datasets/README.md` se conservan en el repositorio.
- **Fixtures sintéticos:** generados de forma determinista por el notebook (`UNYX_Storage_Quality_Benchmark.ipynb`) si no existen. Están claramente identificados en `dataset_manifest.json` y en el inventario (`origin`).
- **Documentos ficticios:** los comprobantes y PDF incluyen la leyenda "DOCUMENTO FICTICIO S07" y datos inventados; no corresponden a personas, ventas ni clientes reales.
- **Fotografías reales:** solo deben incorporarse imágenes autorizadas, sin metadatos personales innecesarios. Seguir las instrucciones de `../README.md`.
- **Validación visual:** las calificaciones humanas se registran manualmente en `notebooks/results/s07/visual_review.csv`; el notebook nunca asigna automáticamente una calificación visual.

## Categorías y perfiles actuales (no modificar sin autorización)

| Carpeta | Categoría de carga |
|---|---|
| `products/` | `product_image` (y `catalog` si se etiqueta en el manifiesto) |
| `warehouse/` | `warehouse_evidence` |
| `damages/` | `damage_evidence` |
| `deliveries/` | `delivery_photo` |
| `receipts/` | `payment_receipt` |
| `signatures/` | `delivery_signature` |
| `documents/` | `invoice`, `credit_document`, `technical_sheet`, `catalog` (PDF/imagen) |
| `invalid/` | Solo pruebas de rechazo robusto; no entra en la matriz |

## Privacidad

No incluir nombres, cédulas, direcciones, teléfonos, cuentas bancarias, tokens ni datos de clientes reales en las imágenes de prueba. Los reportes generados excluyen credenciales y URLs firmadas.
