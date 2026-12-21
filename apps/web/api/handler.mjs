// Vercel supplies the Neon connection to the server at runtime. Redeploy after linking the database.
import { app } from "../../server/dist/index.js";

export default { fetch: app.fetch };
