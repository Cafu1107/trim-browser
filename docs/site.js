'use strict';
// English is in the HTML; this swaps in Turkish and remembers the choice.
(() => {
  const TR = {
    skip: 'İçeriğe geç',
    docid: 'Ürün veri sayfası',
    lede: 'İçinde daha az şey olan bir masaüstü tarayıcı. Reklamlar yüklenmeden durdurulur, bakmadığın sekmeler belleği geri verir ve pencerenin her parçası kapatılabilir.',
    download: 'Windows için indir',
    download2: "Trim 0.3.6'i indir",
    notes: 'Sürüm notları',
    fine: 'Ücretsiz ve açık kaynak. Kurulum dosyası henüz imzalı değil, bu yüzden Windows onay isteyebilir. <a href="#limits">Neden</a>',
    's.version': 'Sürüm', 's.date': 'Yayın', 's.dateV': '13 Ara 2026', 's.os': 'Sistem', 's.osV': 'Windows 10 / 11, 64 bit',
    's.size': 'Kurulum', 's.engine': 'Motor', 's.lang': 'Arayüz', 's.license': 'Lisans', 's.price': 'Ücret',
    's.priceV': 'Yok. Hesap yok, veri toplama yok.',
    f1: 'Gelişmiş ön ayar. İki grupta dikey sekmeler; bölünmüş ekranda Wikipedia ve MDN.',
    'h.presets': 'İki ön ayar, tek tarayıcı',
    'r.presets': "İlk açılışta Trim bellek ve çekirdek sayına bakıp bir ön ayar önerir: 12 GB ya da 6 çekirdeğin altında Optimize, üstünde Gelişmiş. Sonradan tek bir ayarı değiştirirsen ön ayar Özel olur.",
    'c.presets': 'Her ön ayarın açtığı ayarlar',
    't.setting': 'Ayar', 't.adv': 'Gelişmiş', 't.sleep': 'Boştaki sekme uyur', 't.layout': 'Sekme düzeni', 't.top': 'Üstte', 't.side': 'Solda dikey panel',
    't.palette': 'Komut paleti <kbd>Ctrl K</kbd>', 't.float': 'Yüzen sayfa', 't.anim': 'Animasyonlar', 't.reduced': 'Azaltılmış', 't.full': 'Tam',
    't.newtab': 'Yeni sekme sayfası', 't.simple': 'Sade', 't.rich': 'Saat ve istatistik', 't.block': 'Reklam ve izleyici engelleme',
    on: 'Açık', off: 'Kapalı',
    f2: 'Tek ilk açılış ekranı. Enter öneriyi kabul eder; Atla da aynısını yapar.',
    'h.block': 'Engelleme ve gizlilik',
    'r.block': 'Reklam ve izleme sunucularına giden istekler bilgisayardan çıkmadan iptal edilir; ağır sitelerdeki hızın çoğu buradan gelir.',
    f3: 'Kalkan paneli. Sayılar sayfa başınadır; ikinci anahtar siteyi hatırlar.',
    'b.lists': 'Filtre listeleri', 'b.update': 'Liste güncelleme', 'b.updateV': 'Günlük, doğrudan uBlock Origin listelerinden; pencere takılmasın diye arka planda işlenir',
    'b.site': 'Site başına', 'b.siteV': 'Engelleme tek bir site için kapatılabilir ve kapalı kalır',
    'b.https': 'Yalnızca HTTPS', 'b.httpsV': 'Varsayılan olarak açık. Düz HTTP sayfalarından önce uyarı çıkar',
    'b.perm': 'İzinler', 'b.permV': 'Kamera ve mikrofon ayrı sorulur, site başına hatırlanır; adres çubuğundaki kilit gösterir ve değiştirir',
    'b.site2': 'Site verileri', 'b.site2V': 'Aynı panel tek bir sitenin çerezlerini ve kaydettiklerini siler',
    'b.links': 'Temiz linkler', 'b.linksV': 'İzleme ekleri (utm_, fbclid, gclid…) sayfa yüklenmeden adresten çıkarılır',
    'b.gpc': 'Global Privacy Control', 'b.gpcV': 'Her siteye gönderilir: verilerimi satma, paylaşma',
    'b.exit': 'Kapanışta', 'b.exitV': 'İsteğe bağlı olarak geçmişi, önbelleği ve çerezleri siler',
    'b.priv': 'Gizli pencereler', 'b.privV': 'Bellekte tek bir oturum; son gizli pencere kapanınca silinir',
    'b.dns': 'Güvenli DNS', 'b.dnsV': 'Adresler HTTPS üzerinden sorulur (Cloudflare, Quad9, Google ya da AdGuard); ağ bunları okuyamaz, değiştiremez',
    'b.rtc': 'WebRTC', 'b.rtcV': 'Görüntülü aramalar yerel IP adresini açığa çıkaramaz',
    'b.3p': 'Üçüncü taraf çerezler', 'b.3pV': 'Her yerde engellenebilir; Sıkı koruma düzeyinde açık',
    'b.cookie': 'Çerez uyarıları', 'b.cookieV': 'İzin pencereleri gizlenir, çoğu zaman “reddet” denir (EasyList Cookie ve uBlock Origin’in çerez listesi)',
    'b.danger': 'Tehlikeli siteler', 'b.dangerV': 'Kötü amaçlı yazılım, dolandırıcılık ve sahte indirmeleriyle bilinen sitelerden önce uyarı (uBlock Origin’in badware listesi, bu bilgisayarda denetlenir)',
    'b.cert': 'Sertifikalar', 'b.certV': 'Kilit paneli sitenin sertifikasını kimin verdiğini ve ne zamana kadar geçerli olduğunu gösterir',
    'h.tabs': 'Sekmeler ve okuma',
    'r.tabs': 'Uyuyan sekmeler yerini, başlığını ve simgesini korur. Tıklayınca yeniden yüklenir; ses çalan sekmeler hiç uyumaz.',
    'x.pin': 'Sabitlenmiş sekmeler', 'x.pinV': 'Yalnızca simge, hep en başta, kapatma düğmesi yok',
    'x.groups': 'Sekme grupları', 'x.groupsV': 'Adlı, renkli, daraltılabilir; oturumla birlikte kaydedilir',
    'x.split': 'Bölünmüş ekran', 'x.splitV': 'İki sekme yan yana, sürüklenebilir ayraçla',
    'x.layout': 'Düzen', 'x.layoutV': 'Dikey ya da üstte; <kbd>Ctrl Shift ,</kbd> değiştirir',
    'x.reader': 'Okuma modu', 'x.readerV': '<kbd>F9</kbd>. Serif ya da sans, üç genişlik, açık, koyu ya da kağıt',
    'x.dark': 'Koyu siteler', 'x.darkV': 'Koyu temada kendi koyu modu olmayan sayfalar koyulaşır; site başına kapatılabilir',
    'x.setup': 'Kurulum', 'x.setupV': 'Soru sormayan tek tıkla kurulum, ardından hoş geldin ekranı ve yedi adım: mod, arama motoru (8 tane ya da kendi motorun), görünüm, koruma düzeyi, şifreler, başlangıç sayfası ve yer imi aktarma, varsayılan tarayıcı',
    'x.upd': 'Güncellemeler', 'x.updV': 'GitHub Releases’tan arka planda iner, yeniden başlatınca kurulur; kapatılabilir',
    'x.pip': 'Resim içinde resim', 'x.pipV': 'Sayfadaki her video için',
    'x.tasks': 'Görev yöneticisi', 'x.tasksV': '<kbd>Shift Esc</kbd>. Her işlemin belleği, işlemcisi ve içinde ne çalıştığı',
    'x.pw': 'Şifreler', 'x.pwV': "HTTPS sitelerdeki girişleri Windows şifrelemesiyle kaydeder; doldurur, güçlü şifre üretir, zayıf, tekrar eden ve sızmış şifreleri işaretler. Chrome CSV içe ve dışa aktarma",
    'x.ws': 'Çalışma alanları', 'x.wsV': 'Tek pencerede ayrı sekme setleri; yalnız açık olan bellek kullanır',
    'x.panel': 'Yan panel', 'x.panelV': 'WhatsApp, Telegram, çeviri ya da herhangi bir site sekmelerin sağında, geniş olanlar sığacak kadar küçülür; kapatınca sayfası da kapanır',
    'x.preview': 'Sekme önizlemesi', 'x.previewV': 'Sekmenin üzerine gelince sayfası, başlığı ve adresi görünür',
    'x.rl': 'Okuma listesi', 'x.rlV': 'Sonra okumak için sayfa ve bağlantılar; okunmamışlar yeni sekmede de',
    'x.media': 'Medya', 'x.mediaV': 'Araç çubuğundaki düğme ses çalan sekmeleri listeler: oynat, duraklat, sessize al, git',
    'x.more': 'Küçük şeyler', 'x.moreV': 'Sayfa için QR kodu, “Vurgu bağlantısını kopyala”, bulmada büyük/küçük harf, sekme aramasında son kapatılanlar, varsayılan ve site başına yakınlaştırma, indirme klasörü ya da her seferinde sor, indirme bitince “Klasörde göster”, indirmelerde arama, kapatılan pencereyi geri açma, sekmeyi çoğaltma, yazım denetimi anahtarı, pil tasarrufu',
    'x.ext': 'Eklentiler', 'x.extV': "Chrome Web Mağazası'ndan; kurmadan önce her birinin neler yapabildiğini listeler; araç çubuğu düğmeleri, açılır pencereler ve yan paneller; Claude, MetaMask ve ses yükseltici çalışır",
    'x.share': 'Ekran paylaşımı', 'x.shareV': 'Meet, Discord, Teams: tüm ekranı, bir pencereyi ya da bir sekmeyi sesiyle paylaş; seçmeden hiçbir şey paylaşılmaz',
    'x.tools': 'Adres çubuğu', 'x.toolsV': 'Yazarken işlemleri hesaplar (<code>12*7+3</code>) ve anahtar sözcükle sitede arar (<code>yt</code>, <code>w</code>, <code>gh</code>…; liste için <code>@</code> yaz)',
    'x.page': 'Sayfa araçları', 'x.pageV': 'Sayfayı kaydet, kaynağı görüntüle, ekran görüntüsü, çeviri ve <kbd>Ctrl Shift A</kbd> ile sekme arama',
    'x.sync': 'Eşitleme', 'x.syncV': 'Yer imleri ve şifreler bilgisayarlarında aynı kalır; seçtiğin bir klasör üzerinden (OneDrive, Google Drive, USB bellek). Sunucu yok, hesap yok; eşitleme parolanla şifrelenir',
    'x.bm': 'Yer imleri', 'x.bmV': "Çubuk, klasörler, arama; tüm sekmeleri yer imine ekleme; tek sayfada Chrome, Edge, Brave ya da Vivaldi'den yer imi, geçmiş, şifre ve eklenti taşıma",
    f4: 'Uzun bir makalede okuma modu. Sayfa iki kez temizlenir: okunurken ve gösterilirken.',
    'h.look': 'Görünüm',
    'r.look': "Altı tema ve Windows'u izleyen Sistem. Siteler de bu tercihi görür. Vurgu rengi, sıkı yoğunluk ve yeni sekme arka planı (kendi resmin dahil) ayrı ayarlardır.",
    'c.themes': 'Temalar ve arka plan, vurgu renkleri',
    't.theme': 'Tema', 't.scheme': 'Tür', 't.bg': 'Arka plan', 't.accent': 'Vurgu',
    'th.night': 'Gece', 'th.day': 'Gündüz', 'th.ocean': 'Okyanus', 'th.forest': 'Orman', 'th.ember': 'Kor', 'th.sand': 'Kum',
    dark: 'Koyu', light: 'Açık',
    f5: 'Okyanus teması, kutup ışığı arka planı.',
    f6: 'Gündüz temasında Ayarlar; üstte anlık bellek kullanımı.',
    'h.keys': 'Klavye',
    'r.keys': 'Kısayollar odak sayfadayken de tarayıcının kendi denetimlerindeyken de aynı çalışır.',
    'k.t': 'Yeni sekme', 'k.st': 'Kapanan sekmeyi aç', 'k.sn': 'Gizli pencere', 'k.k': 'Komut paleti', 'k.l': 'Adres çubuğu',
    'k.f': 'Sayfada bul', 'k.d': 'Yer imine ekle', 'k.h': 'Geçmiş', 'k.j': 'İndirilenler', 'k.f9': 'Okuma modu', 'k.esc': 'Görev yöneticisi',
    'k.a': 'Açık sekmelerde ara',
    'k.del': 'Tarama verilerini temizle',
    'h.limits': 'Bilinen sınırlar',
    'r.limits': 'Trim\'in henüz yapmadıkları; kurmadan önce karar verebilesin diye açıkça.',
    'l.sign': 'İmzasız kurulum', 'l.signV': 'Windows SmartScreen dosyayı henüz tanımıyor. <b>Ek bilgi</b>, sonra <b>Yine de çalıştır</b>\'ı seç. Her sürüm açık depodaki etiketli bir commit\'ten derlenir.',
    'l.drm': 'Netflix, Disney+, Spotify', 'l.drmV': "0.3.5'ten beri Widevine ile oynar. Windows'taki Chrome gibi Widevine'ın yazılım seviyesi kullanılır; bazı servisler çözünürlüğü sınırlar (Netflix 720p–1080p).",
    'l.ext': 'Chrome eklentileri', 'l.extV': "Çoğu çalışır; yan paneller, sekme yakalama ve hata ayıklayıcı dahil. Chrome eşitlemesi ya da Google hesabıyla giriş isteyenler çalışmayabilir; gizli pencerelerde eklentiler kapalıdır.",
    'l.mem': 'Sayfa başına bellek', 'l.memV': 'Motor Chromium olduğu için Chrome\'la aşağı yukarı aynı. Kazanç uyuyan sekmelerden, uykuda açılan oturumlardan ve hiç yüklenmeyen reklamlardan gelir.',
    'l.os': 'macOS, Linux', 'l.osV': 'Electron oralarda çalışır ama Trim yalnızca Windows\'ta derlenip test ediliyor.',
    'h.src': 'Kaynak kod',
    'r.src': 'GPL-3.0. Yirmi dört uçtan uca test gerçek uygulamayı çalıştırır ve her değişiklikte ekran görüntüsü alır.',
    repo: 'Depo', issues: 'Sorun bildir',
    foot: 'Bu sayfa başka sunuculardan hiçbir şey yüklemez: betik, font ya da izleyici yok.',
    'a.hero': 'Gelişmiş ön ayarda Trim: iki renkli gruba ayrılmış dikey sekme listesi, bölünmüş ekranda yan yana Wikipedia ve MDN',
    'a.onb': 'İlk açılış ekranı: Optimize ve Gelişmiş kartları; 32 GB, 32 çekirdekli bilgisayar için Gelişmiş önerilmiş',
    'a.block': 'Bir sözlük sitesinin üstünde kalkan paneli: 17 reklam ve izleyici engellenmiş, engelleme ve bu site için anahtarlar',
    'a.reader': 'Okuma modunda sıcak hava balonları hakkında bir Wikipedia makalesi, koyu tema ve serif başlık',
    'a.newtab': 'Okyanus temasında, kutup ışığı arka planlı yeni sekme sayfası: büyük saat ve üç site kısayolu',
    'a.settings': 'Gündüz temasında Ayarlar sayfası: ön ayarlar, sekme uyutma ve tema seçici',
  };

  const EN = new Map();
  const nodes = [...document.querySelectorAll('[data-t]')];
  const alts = [...document.querySelectorAll('[data-t-alt]')];
  nodes.forEach((n) => EN.set(n, n.innerHTML));
  alts.forEach((n) => EN.set(n, n.alt));
  const buttons = [...document.querySelectorAll('.lang button')];

  function apply(lang) {
    const tr = lang === 'tr';
    for (const n of nodes) n.innerHTML = tr && TR[n.dataset.t] != null ? TR[n.dataset.t] : EN.get(n);
    for (const n of alts) n.alt = tr && TR[n.dataset.tAlt] ? TR[n.dataset.tAlt] : EN.get(n);
    document.documentElement.lang = lang;
    document.title = tr ? 'Trim: Windows için hafif bir masaüstü tarayıcı' : 'Trim: a lean desktop browser for Windows';
    for (const b of buttons) b.setAttribute('aria-pressed', String(b.dataset.lang === lang));
  }

  let saved = null;
  try { saved = localStorage.getItem('trim-lang'); } catch { /* storage blocked */ }
  const initial = saved || ((navigator.language || '').toLowerCase().startsWith('tr') ? 'tr' : 'en');
  if (initial !== 'en') apply(initial);

  for (const b of buttons) {
    b.addEventListener('click', () => {
      apply(b.dataset.lang);
      try { localStorage.setItem('trim-lang', b.dataset.lang); } catch { /* ignore */ }
    });
  }
})();
