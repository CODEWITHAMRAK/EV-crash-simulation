import { handleMimoChat } from '../../server/mimoProxy.js'

export default function handler(req, res) {
  return handleMimoChat(req, res, process.env)
}
