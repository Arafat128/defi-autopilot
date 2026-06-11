import crypto from 'node:crypto'
import { loadEnv } from './env'

loadEnv()

function getKey(): Buffer {
  const secret = process.env.PRIVILEGE_ENC_KEY
  if (!secret) throw new Error('PRIVILEGE_ENC_KEY is not set in .env')
  return crypto.createHash('sha256').update(secret).digest()
}

/** AES-256-GCM encrypt → base64(iv|tag|ciphertext) */
export function encryptToken(plaintext: string): string {
  const iv = crypto.randomBytes(12)
  const cipher = crypto.createCipheriv('aes-256-gcm', getKey(), iv)
  const enc = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()])
  return Buffer.concat([iv, cipher.getAuthTag(), enc]).toString('base64')
}

export function decryptToken(payload: string): string {
  const buf = Buffer.from(payload, 'base64')
  const iv = buf.subarray(0, 12)
  const tag = buf.subarray(12, 28)
  const data = buf.subarray(28)
  const decipher = crypto.createDecipheriv('aes-256-gcm', getKey(), iv)
  decipher.setAuthTag(tag)
  return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8')
}
