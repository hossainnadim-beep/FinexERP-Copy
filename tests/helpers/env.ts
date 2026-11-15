// Point the app's database client at the TEST database (restricted role, RLS on).
import "dotenv/config";

if (!process.env.TEST_DATABASE_URL) throw new Error("TEST_DATABASE_URL is not set (run scripts/db-setup.sh)");
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
