// Run only on the user's own machine/server. The token is never printed.
const token=process.env.TELEGRAM_BOT_TOKEN,chat=process.env.TELEGRAM_CHAT_ID;
if(!token){console.error('TELEGRAM_BOT_TOKEN ortam değişkeni eksik. Anahtarı yalnız özel .env dosyanıza yazın.');process.exit(1);}
async function call(method,params={}){
  try{
    const r=await fetch('https://api.telegram.org/bot'+token+'/'+method,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(params),signal:AbortSignal.timeout(8000),redirect:'error'});
    if(!r.ok)throw Error('Telegram HTTP '+r.status);
    const x=await r.json();if(!x.ok)throw Error('Telegram yanıt hatası');return x.result;
  }catch{throw Error('Telegram bağlantısı başarısız. Tokenı paylaşmadan ayarları kontrol edin.');}
}
try{
  const me=await call('getMe');console.log('Bot doğrulandı: @'+me.username);
  if(process.argv.includes('--find-chat')){
    const updates=await call('getUpdates',{limit:20,timeout:0,allowed_updates:['message']});
    const ids=[...new Set(updates.filter(u=>u.message?.chat?.type==='private').map(u=>String(u.message.chat.id)))];
    console.log(ids.length?'Özel sohbet ID listesi (kendi sohbetinizi seçin): '+ids.join(', '):'Botunuzu Telegram’dan açıp /start gönderin, sonra tekrar çalıştırın.');
  }else if(chat){await call('sendMessage',{chat_id:chat,text:'GEM Hunter Telegram test bildirimi — gerçek para kullanılmıyor.'});console.log('Test mesajı gönderildi.');}
  else console.log('TELEGRAM_CHAT_ID eksik. --find-chat ile kendi sohbet ID’nizi bulun.');
}catch(e){console.error(e.message);process.exitCode=1;}
