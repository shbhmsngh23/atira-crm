export type AppEcho = {id?:string; to?:string; timestamp?:string; type?:string; text?:{body?:string}}

// Coexistence mirrors outbound messages from the business phone. Never use
// the business sender as a customer or run an inbound bot on an echo.
export function parseAppText(echo:AppEcho, businessPhone:string) {
  if (!echo || echo.type !== 'text' || typeof echo.text?.body !== 'string' || !echo.text.body.trim()) return null
  if (!echo.id || typeof echo.id !== 'string' || !echo.to || !/^\d{7,15}$/.test(echo.to)) return null
  if (!businessPhone || businessPhone.replace(/\D/g,'')===echo.to) return null
  if (!echo.timestamp || !/^\d{10}$/.test(echo.timestamp) || Number(echo.timestamp)*1000 > Date.now()+300000) return null
  return {id:echo.id, phone:echo.to, body:echo.text.body, at:new Date(Number(echo.timestamp)*1000).toISOString()}
}
