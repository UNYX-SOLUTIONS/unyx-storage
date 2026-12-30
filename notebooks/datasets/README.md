# Dataset local de validación S07 — UNYX Storage

Este directorio contiene **datos locales que no se versionan en Git**. El notebook `notebooks/UNYX_Storage_Quality_Benchmark.ipynb` lee las imágenes desde `notebooks/datasets/altosa/` y escribe los resultados sanitizados en `notebooks/results/s07/`.

## Reglas

- No commitear fotografías, comprobantes, firmas ni documentos de clientes.
- No descargar ni usar fotografías de clientes sin autorización escrita.
- No acceder al ERP real de ALTOSA ni a datos de producción.
- No incluir datos personales innecesarios en archivos de resultados.
- Los resultados del notebook son sanitizados (sin tokens, cookies, API Keys, contraseñas ni URLs firmadas).

## Estructura

```text
notebooks/datasets/
  README.md
  altosa/
    README.md
    products/          # product_image (fotos de producto, etiquetas, QR)
    warehouse/         # warehouse_evidence (estantes, cajas, ubicaciones)
    damages/           # damage_evidence (rayones, fisuras, golpes)
    deliveries/        # delivery_photo (entrega, bultos, evidencia)
    receipts/          # payment_receipt (comprobantes ficticios o autorizados)
    signatures/        # delivery_signature (PNG con transparencia)
    documents/         # PDF / documentos (facturas, fichas, catálogos)
    invalid/           # archivos corruptos/no soportados para pruebas de robustez
```

## Fixtures sintéticos

Si el directorio del dataset no contiene archivos (o faltan los fixtures declarados en `dataset_manifest.json`), el notebook genera automáticamente fixtures sintéticos reproducibles y marca su origen como:

- `synthetic_photo`: fotografía sintética con texturas, etiquetas, texto pequeño y/o QR.
- `synthetic_label`: etiqueta/QR sintético de alta legibilidad.
- `synthetic_document_image`: comprobante/documento ficticio renderizado como imagen (marca de agua "DOCUMENTO FICTICIO S07").
- `synthetic_signature`: firma sintética con canal alfa.
- `fictitious_document`: PDF ficticio mínimo sin datos reales.
- `synthetic_invalid`: archivo corrupto o cabecera HEIC falsa para probar rechazo controlado.

Los resultados sobre fixtures sintéticos son **preliminares** y no sustituyen la validación visual humana con fotografías representativas reales.

## Cómo incorporar fotografías representativas reales

1. Colocar archivos autorizados en la subcarpeta de su categoría (JPEG/PNG/WebP; PDF en `documents/`). Nombres descriptivos sin datos personales.
2. Opcionalmente crear/editar `notebooks/datasets/altosa/dataset_manifest.json` con entradas:
   ```json
   {
     "files": [
       {
         "path": "products/foto_real_producto_01.jpg",
         "category": "product_image",
         "origin": "representative_real_photo",
         "expected_qr": null,
         "notes": "Autorizada para benchmarking interno S07"
       }
     ]
   }
   ```
   Los archivos presentes sin entrada en el manifiesto se inventarían con origen `user-provided (sin clasificar)`.
3. Ejecutar el notebook. Las métricas se calcularán sobre todos los archivos válidos del inventario; la matriz completa se aplica a las fotografías designadas como normales (`dataset_role=matrix` en el manifiesto o selección configurable).
4. Los archivos reales permanecen locales (ignorados por Git); solo se conservan métricas agregadas y comparaciones visuales sanitizadas.
