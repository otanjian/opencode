import { randomUUID } from "node:crypto"

const saves = new Map<string, { sender: number; reply: (saved: boolean) => void }>()

export function acknowledgeFlush(sender: number, id: string, saved: boolean) {
  const request = saves.get(id)

  if (request?.sender === sender) request.reply(saved)
}

/** Only the bound renderer can confirm its own save. A closed or unresponsive window blocks this attempt. */
export async function requestFlush(sender: number, emit: (id: string) => boolean, timeout = 30_000) {
  const id = randomUUID()
  const ack = Promise.withResolvers<boolean>()
  saves.set(id, { sender, reply: ack.resolve })
  const timer = setTimeout(() => ack.resolve(false), timeout)

  try {
    if (!emit(id) || !(await ack.promise)) throw new Error("A window could not save its changes")
  } finally {
    clearTimeout(timer)
    saves.delete(id)
  }
}
