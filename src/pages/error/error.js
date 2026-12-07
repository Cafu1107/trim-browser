'use strict';
(() => {
  const q = new URLSearchParams(location.search);
  const url = q.get('u') || '';
  const code = q.get('c') || '';
  const desc = q.get('d') || '';
  const $ = (s) => document.querySelector(s);
  const esc = (v) => String(v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  let host = url;
  try { host = new URL(url).host || url; } catch { /* keep */ }
  host = esc(host.slice(0, 200));

  const NET = {
    '-105': ['Sunucu bulunamadı', `<b>${host}</b> adresinin sunucusu bulunamadı.`, ['Adresi doğru yazdığından emin ol.', 'İnternet bağlantını kontrol et.']],
    '-137': ['Sunucu bulunamadı', `<b>${host}</b> adresi çözümlenemedi.`, ['Adresi kontrol et.', 'DNS ayarlarını ya da VPN\'i kontrol et.']],
    '-106': ['İnternet bağlantısı yok', 'Bilgisayar internete bağlı görünmüyor.', ['Wi-Fi ya da kablo bağlantını kontrol et.', 'Modemi yeniden başlatmayı dene.']],
    '-21': ['Ağ değişti', 'Bağlantı kurulurken ağ değişti.', []],
    '-102': ['Bağlantı reddedildi', `<b>${host}</b> bağlantıyı reddetti.`, ['Site kapalı olabilir.', 'Güvenlik duvarı ya da proxy engelliyor olabilir.']],
    '-118': ['Zaman aşımı', `<b>${host}</b> çok uzun süre yanıt vermedi.`, ['Biraz sonra tekrar dene.']],
    '-7': ['Zaman aşımı', `<b>${host}</b> çok uzun süre yanıt vermedi.`, ['Biraz sonra tekrar dene.']],
    '-109': ['Adrese ulaşılamıyor', `<b>${host}</b> adresine ulaşılamıyor.`, []],
    '-101': ['Bağlantı kesildi', 'Bağlantı yarıda sıfırlandı.', ['Tekrar dene.']],
    '-100': ['Bağlantı kapandı', 'Sunucu bağlantıyı beklenmedik şekilde kapattı.', []],
    '-324': ['Boş yanıt', `<b>${host}</b> hiçbir veri göndermedi.`, []],
    '-310': ['Çok fazla yönlendirme', `<b>${host}</b> sayfayı sürekli başka yere yönlendiriyor.`, ['Bu site için çerezleri temizlemeyi dene.']],
    '-300': ['Geçersiz adres', 'Bu adres anlaşılamadı.', []],
    '-301': ['Desteklenmeyen adres', 'Bu adres türü Trim\'de açılamıyor.', []],
    '-302': ['Desteklenmeyen adres', 'Bu adres türü Trim\'de açılamıyor.', []],
    '-6': ['Dosya bulunamadı', 'Bu dosya taşınmış ya da silinmiş olabilir.', []],
    '-10': ['Erişim engellendi', 'Bu dosyaya erişim izni yok.', []],
  };

  let title = 'Bu sayfaya ulaşılamıyor';
  let text = `<b>${host}</b> açılamadı.`;
  let tips = [];
  const n = Number(code);
  if (code === 'crash') {
    title = 'Bu sekme çöktü';
    text = 'Sayfayı çalıştıran işlem beklenmedik şekilde kapandı.';
    tips = ['Yeniden yüklemek genelde düzeltir.', 'Tekrarlarsa sayfa çok fazla bellek kullanıyor olabilir.'];
    document.title = 'Sekme çöktü';
  } else if (n <= -200 && n > -300) {
    title = 'Bağlantı güvenli değil';
    text = `<b>${host}</b> geçerli bir güvenlik sertifikası sunmadı. Biri bağlantıyı dinliyor olabilir, bu yüzden sayfa açılmadı.`;
    tips = ['Bilgisayarın tarih ve saatinin doğru olduğunu kontrol et.', 'Halka açık Wi-Fi ağlarında bu hata daha sık görülür.'];
  } else if (NET[code]) {
    [title, text, tips] = NET[code];
  }

  $('#title').textContent = title;
  $('#desc').innerHTML = text; // only our own strings plus the escaped host
  $('#tips').innerHTML = tips.map((t) => `<li>${t}</li>`).join('');
  $('#code').textContent = code === 'crash' ? `Neden: ${desc}` : `${desc || 'HATA'} (${code})`;
  $('#retry').textContent = code === 'crash' ? 'Yeniden yükle' : 'Tekrar dene';
  if (/^(https?|file):/i.test(url)) $('#retry').addEventListener('click', () => location.replace(url));
  else $('#retry').hidden = true;
})();
