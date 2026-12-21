// Vercel supplies the database connection at runtime. After redeploying,
// check /api/indexer for the provider and the ledger loaded on startup.
import { app } from "../../server/dist/index.js";

export default { fetch: app.fetch };
