import { cargarEnv } from '../src/config/env.js';

cargarEnv();

// La suite nunca envía emails reales aunque el .env tenga la key de Resend
// (rebotes a @ejemplo.test dañarían la reputación del dominio). Para probar el
// envío real a propósito: TEST_EMAIL_REAL=1 npm test
if (process.env.TEST_EMAIL_REAL !== '1') {
  delete process.env.RESEND_API_KEY;
  delete process.env.EMAIL_REMITENTE;
}
