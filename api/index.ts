import { attachErrorHandler, createApiApp } from '../server-app.ts';

// Disable Vercel's automatic body parser so Express handles both
// express.raw() (Stripe webhook signatures) and express.json().
export const config = {
  api: {
    bodyParser: false,
  },
};

const app = createApiApp();
attachErrorHandler(app);

export default app;
