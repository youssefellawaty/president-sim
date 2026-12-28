// Vercel serverless entry: wraps the Express app.
import app from '../server.mjs';
export default function handler(req, res) {
  return app(req, res);
}
