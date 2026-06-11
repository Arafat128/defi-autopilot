// Optional notifications bot (rule triggered / executed / denied / error).
// This is SEPARATE from approvals — approvals are native via t.me/waap_xyz_bot.
export async function notify(text: string): Promise<void> {
  const token = process.env.TELEGRAM_BOT_TOKEN
  const chatId = process.env.TELEGRAM_CHAT_ID
  if (!token || !chatId) return
  try {
    await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId, text, disable_web_page_preview: true }),
    })
  } catch (e) {
    console.warn('[notify] failed:', e)
  }
}
