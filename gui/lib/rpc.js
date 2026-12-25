// Calls one of this plugin's server RPCs through `Server.RpcAsync`, like the Kanban, Orchestration and Goal 2.6
// GUIs. `POST /api/rpc/<id>/<method>` answers `{ output }`; a failure is an RpcError body `{ _tag, type, message, data }`.
// Kept host-free: the window half passes its Server service in, tests pass a fake.

function failure(response) {
  const json = response && response.json
  const body = json && typeof json === "object" ? json : {}
  const status = response ? response.status : 0
  const message = (typeof body.message === "string" && body.message) ||
    (response && typeof response.error === "string" && response.error) ||
    (response && typeof response.text === "string" && response.text.trim()) ||
    (status ? `The server answered ${status}.` : "The server did not answer.")
  const error = new Error(message)
  error.name = (typeof body.type === "string" && body.type) || (typeof body._tag === "string" && body._tag) || "Error"
  if (typeof body.type === "string") error.type = body.type
  else if (typeof body._tag === "string") error.type = body._tag
  error.status = status
  error.data = body.data
  return error
}

/** `call(method, input, { server, directory })` resolves to the method's output; a failure throws. */
function createRpc(Server, rpcId) {
  return async function call(method, input, options) {
    const opts = {}
    if (options && options.directory) opts.directory = options.directory
    if (options && options.server) opts.server = options.server
    const response = await Server.RpcAsync(rpcId, method, input, opts)
    if (!response || !response.ok) throw failure(response)
    const json = response.json
    return json && typeof json === "object" && Object.prototype.hasOwnProperty.call(json, "output") ? json.output : json
  }
}

module.exports = { createRpc, failure }
