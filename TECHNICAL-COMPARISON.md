# Technical comparison upgrade
Copy your existing private .env into the extracted project. Run npm ci --include=dev, npm run build, npm start.
Back up MySQL before deployment. Startup adds products.specifications JSON if missing (ALTER privilege required).
Admin or manager: Manage products > Edit > Technical specifications > Save product.
Public Compare: choose up to three products, toggle differences, add to RFQ.
Numerical specifications are intentionally blank because supplied catalog contains no verified dimensions or electrical ratings. Qualitative defaults are based on seed.json and can be overridden in the editor, including by clearing a field. Use the units displayed in field labels. Differences compare known text values (case-insensitive), not engineering equivalence or numeric conversions. Existing quotation and enquiry deletion code is retained.
