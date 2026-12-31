import { handleAkshay } from '../../server/akshay.mjs'

export default request => handleAkshay(request)

// Enforced by Netlify across all function instances.
export const config = {
  path: '/api/akshay',
  rateLimit: { windowLimit: 10, windowSize: 60, aggregateBy: ['ip', 'domain'] },
}
