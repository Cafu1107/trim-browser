# Trim — plan (çalışma adı, değişebilir)

Kendi masaüstü tarayıcımız. İlk açılışta animasyonlu bir ekranda **Optimize** ya da **Gelişmiş** deneyim seçilir;
seçim yalnızca bir ayar paketidir, her şey Ayarlar'dan tek tek değiştirilebilir.

## 1. Teknoloji

| Karar | Neden |
|---|---|
| **Electron 45** (Chromium motoru) | Her sekme gerçek bir Chromium sayfası (`WebContentsView`). Siteler Chrome'daki gibi çalışır. |
| Tauri değil | Tauri'de çoklu webview hâlâ "unstable", WebView2 sekme yönetimi kısıtlı; ayrıca bu PC'de rustc çökmeleri var. |
| Arayüz: saf HTML/CSS/JS (framework yok) | Açılış hızı ve düşük bellek: Optimize modunun ruhu. |
| Veri: `userData` altında JSON dosyaları | Ayarlar, oturum, geçmiş, istatistik. Basit, okunur, yedeklenir. |

**Mimari:** Tek pencere (`BaseWindow`). Pencerenin tamamını kaplayan şeffaf bir arayüz katmanı (sekmeler, adres çubuğu) ve
onun "deliğine" oturan aktif sekme görünümü. Menü/öneri/komut paleti açılınca arayüz katmanı sayfanın üstüne alınır
(prototipte doğrulandı).

```
src/main/     main.js (pencere, IPC, komutlar) · tabs.js · store.js · modes.js · url.js
              blocker.js · downloads.js · permissions.js · contextmenu.js · shortcuts.js
src/preload/  ui.js (arayüz köprüsü) · internal.js (yalnız trim:// sayfalarına API)
src/ui/       index.html · ui.css · onboarding.css · js/*.js
src/pages/    newtab · settings · error · shared  (trim:// protokolüyle sunulur)
test/         run.js + senaryolar (ekran görüntüsüyle otomatik kontrol)
```

## 2. Giriş ekranı ve kullanıcı kaybı

İlk açılışta çıkan her ek adım kullanıcı kaybettirebilir. Bu yüzden kurallar:

1. **Tek ekran, tek tık.** Önerilen mod önceden seçili, Enter yeter.
2. **Akıllı öneri:** RAM < 12 GB ya da < 6 çekirdek → Optimize; aksi halde Gelişmiş. Gerekçe ekranda yazar.
3. **"Şimdilik atla"** → önerilenle devam.
4. **Animasyon < 1 sn'de oturur**, kullanıcıyı bekletmez; "Azaltılmış hareket" açıksa animasyon kapanır.
5. **Geri dönüş kolay:** Menüde tek tıkla mod değişir, Ayarlar'da her ayar ayrı değişir (değişince mod "Özel" olur).
6. Ekran sadece ilk açılışta çıkar; Ayarlar'dan tekrar açılabilir.

Kullanıcı kaybettirecek **asıl** riskler giriş ekranı değil, aşağıdakiler (bkz. §5).

## 3. Modlar

| Ayar | Optimize | Gelişmiş |
|---|---|---|
| Sekme uyutma (kullanılmayan sekme kapatılıp bellek boşaltılır) | 10 dk | 45 dk |
| Animasyonlar | azaltılmış | tam |
| Sekme düzeni | üstte yatay | solda dikey panel |
| Komut paleti (Ctrl+K) | kapalı | açık |
| Yüzen sayfa görünümü (yuvarlak köşeli, kenarlı içerik) | kapalı | açık |
| Yeni sekme sayfası | sade | zengin (animasyonlu arka plan, istatistik) |
| İzleyici engelleme | açık | açık (mod dışı, ayrı ayar) |

## 4. Yol haritası

- **v0.1 (şimdi)**: pencere + özel başlık çubuğu, sekmeler (aç/kapat/geri aç/sürükle), adres çubuğu (adres/arama ayrımı, geçmiş önerileri),
  geri/ileri/yenile, yeni sekme, giriş ekranı, ayarlar, oturum geri yükleme (sekmeler uykuda açılır), klavye kısayolları,
  sağ tık menüsü, sayfada bul, yakınlaştırma, tam ekran video, indirmeler, izin soruları, hata sayfası,
  izleyici engelleme (yerleşik liste), sekme uyutma, komut paleti, dikey sekmeler.
- **v0.2**: geçmiş ve yer imleri sayfaları, adres çubuğunda satır içi tamamlama, açık tema, TR/EN, gizli pencere, sekme ön izleme.
- **v0.3**: bölünmüş ekran, çalışma alanları, okuma modu, sekme başına bellek görünümü.
- **v0.4 (dağıtım)**: electron-builder ile kurulum, otomatik güncelleme (GitHub Releases), CI, uygulama simgesi, varsayılan tarayıcı kaydı.
- **Sonra**: EasyList tabanlı tam reklam engelleyici, Chrome'dan yer imi/şifre içe aktarma, kısmi Chrome eklenti desteği.

## 5. Bilinen sınırlar ve kullanıcı kaybı riskleri

| Risk | Etki | Çözüm |
|---|---|---|
| İmzasız kurulum → Windows SmartScreen "tanınmayan uygulama" uyarısı | Yüksek: indirenlerin çoğu burada vazgeçer | Kod imzalama sertifikası (ücretli) ya da Microsoft Store |
| Netflix/Disney+/Spotify (Widevine DRM) normal Electron'da çalışmaz | Orta | castLabs Electron sürümü + VMP imzası (ileride) |
| Chrome eklentileri (uBlock, şifre yöneticileri) sınırlı | Orta | Yerleşik engelleyici; ileride kısmi eklenti desteği |
| Google girişi "güvenli olmayan tarayıcı" diyebilir | Orta | User-Agent'tan "Electron" çıkarıldı; test edilecek |
| Güvenlik: tarayıcı tüm internete açık | Kritik | Electron'u güncel tut (Chromium yamaları), sandbox + contextIsolation her yerde |
| Kurulum ~100 MB, bellek Chrome'a yakın | Düşük–orta | Optimize modu: sekme uyutma, uykuda oturum geri yükleme |

## 6. Güvenlik ilkeleri

- Tüm web içeriği: `sandbox`, `contextIsolation`, `nodeIntegration: false`, webview etiketi yasak.
- Arayüz IPC'si yalnızca arayüz görünümünden kabul edilir; dahili sayfa API'si yalnızca `trim://` adresinden kabul edilir.
- `trim://` dosya sunucusu dizin dışına çıkışı engeller.
- İzinler (kamera, mikrofon, konum, bildirim...) her site için sorulur.

## 7. Çalıştırma ve test

```
npm install        # ilk sefer
npm start          # tarayıcıyı aç (profil: %APPDATA%\Trim)
npm test           # çeviri kontrolü + 18 otomatik senaryo, geçici profil, ekran görüntüleri test/shots/ altına
npm run test:one -- smoke
```

Geliştirme için ayrı profil: `TRIM_PROFILE=C:\yol\profil npm start`.
Giriş ekranını tekrar görmek için: Ayarlar → Hakkında → "Giriş ekranını tekrar göster".

## 8. v0.1 durumu (2026-12-07)

Bitti ve testli: giriş ekranı, iki mod + Özel, yatay/dikey sekmeler, sekme sürükle-bırak, adres çubuğu + geçmiş önerileri,
komut paleti, menü, sayfada bul, yakınlaştırma, indirmeler, izleyici engelleme, sekme uyutma, oturum geri yükleme,
hata/çökme sayfası, ayarlar sayfası (canlı bellek göstergesi), iç sayfa güvenliği, pencere sürükleme (WM_NCHITTEST ile doğrulandı).

Elle denenmesi gerekenler: izin pencereleri (kamera/mikrofon), sağ tık menüsü, video tam ekran, Google girişi, ses çalan sekme.
Eksik: uygulama simgesi (şimdilik Electron simgesi), kurulum dosyası, açık tema, TR/EN. (Simge, tema ve diller v0.2'de geldi, bkz. §9.)

## 9. v0.2 durumu (2026-12-09)

Bitti ve testli (her adım ayrı commit):

1. İsim Gezgin → Trim, açık repo `cankaragoz11/trim-browser` (GPL-3.0).
2. Çoklu pencere + gizli pencere (gizli pencereler tek bir bellek içi oturumu paylaşır, sonuncusu kapanınca silinir).
3. Diller: TR/EN/DE/ES (`src/i18n/`, eksik anahtar `npm test`'i durdurur).
4. Temalar: Sistem, Gece, Gündüz, Okyanus, Orman, Kor, Kum; vurgu rengi, sıkı yoğunluk, yeni sekme arka planı (kendi resmin dahil).
5. Geçmiş ve yer imleri sayfaları (Chrome/Edge/Brave'den içe aktarma), görev yöneticisi, okuma modu + resim içinde resim,
   sekme grupları, bölünmüş ekran.
6. Güvenlik: EasyList/EasyPrivacy/uBlock Origin ile tam reklam engelleme (site başına kapatılabilir), yalnızca HTTPS modu,
   hatırlanan site izinleri, kapanışta temizleme.
7. Uygulama simgesi (`assets/icon.svg` → `scripts/make-icon.js`), README (İngilizce + Türkçe özet, ekran görüntüleri
   `test/scenarios/readme.js` ile üretilir).

Sırada: electron-builder ile kurulum dosyası + v0.2.0 sürümü, sonra otomatik güncelleme ve CI (§4 v0.4).
Elle denenmesi gerekenler: YouTube ve gerçek sitelerde reklam/scriptlet engelleme, "Bu site için hatırla" izin penceresi.
