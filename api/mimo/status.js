import { handleMimoStatus } from '../../server/mimoProxy.js'

export default function handler(req, res) {
  return handleMimoStatus(req, res, process.env)
}
