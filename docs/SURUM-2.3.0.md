# Voldena 2.3.0

Kişisel dosyaların silinmesi ve taşınması sırasında aşırı geniş koruma uygulanması düzeltildi.

- Taşıma hedefi olarak seçilen sürücü kökü veya klasörün Windows System özniteliği, kaynak dosya gibi değerlendirilmez. Öznitelikler değiştirilmeden dosya hedefe taşınabilir. Gerçek Windows ve uygulama veri dizinlerine hedef seçme koruması sürer.
- Boot, EFI, Recovery ve System Volume Information adları sürücü kökündeki gerçek korumalı konumlarda değerlendirilir. Kişisel belgeler veya proje içindeki aynı adlı klasörler sistem dizini sayılmaz.
- Kullanıcının kendi profilindeki kaynak kod, yapılandırma ve uzantısız sıradan dosyalarda elle silme/taşıma kullanılabilir. Tanımlanamayan içerikler otomatik temizlik önerisi yapılmaz.
- Sistem öznitelikli kaynak dosyalar, bağlantılar, çevrimdışı dosyalar, uygulama verileri ve desteklenmeyen NTFS özellikleri için mevcut kontroller sürer.

Windows Temp, kullanıcı %TEMP% ve NVIDIA/DirectX/AMD shader önbellekleri için ayrı temizlik kategorileri vardır. Temp ve grafik önbelleklerinde en az 24 saattir değişmeyen dosyalar seçilir. Dosyalar işlemden önce yeniden kontrol edilir, kilitli dosyalar atlanır. Seçili sürücü dışındaki konumlar temizliğe dahil edilmez. Temizlik listesi değişmişse önceki onay kabul edilmez. Hızlı temizlik onayında kalıcı temizleme seçeneği işaretlidir, Geri Dönüşüm Kutusu seçeneği de sunulur.

ChatGPT / Codex sekmesi kullanıcı veri klasörlerini, çalışma ortamlarını, eklentileri, çıktıları ve Windows paket konumlarını keşfeder. Klasörleri açarak dosya adı, konum, boyut ve kullanım amacını incelemek mümkündür. Proje bilgisi oturumun ilk metadata kaydındaki çalışma konumundan veya worktree yolundan doğrulanabildiğinde gösterilir. İçeriklerin görevini yalnız adından kesinleştiremeyen durumlar açıklanır. Oturum mesajları ve kimlik bilgileri arayüze aktarılmaz.

Uygun dosya ve klasörler ChatGPT/Codex kapalıyken başka bir yerel NTFS klasörüne SHA-256 doğrulamasıyla taşınabilir. Eski yol klasörlerde junction, dosyalarda sembolik bağlantıyla korunur. Önizleme, boş alan, süreç, kaynak değişikliği, üzerine yazmama, iptal ve hata geri alma kontrolleri uygulanır. Windows tarafından yönetilen paketler, hesap dosyaları, canlı veritabanları ve özel dosyalar tek başına taşınamaz. Hedef disk uygulama kullanılırken bağlı olmalıdır. Açık uygulamalarla yarışan son anda yeniden başlatma işletim sistemi tarafından kilitlenmez, kullanıcı uygulamaları işlem bitene kadar kapalı tutmalıdır.

Kilitli/kullanımda, erişimi reddedilen, sonradan değişen veya kaldırılan dosyalar ayrı atlama sayısı ve nedenleriyle raporlanır. Diğer dosyaların temizliği sürer. Gerçek işlem hataları ayrıca gösterilir. Temizlik sonunda ayrıntı penceresi ve teknik günlükten kalan dosyaların nedenleri incelenebilir.

Codex dosyaları yeniden oluşturulabilir önbellek, tekrar kurulum gerektiren çalışma ortamı, kullanıcı/sohbet/proje verisi ve doğrulanamayan içerik olarak açıklanır. Oturum başlığındaki çalışma yolu ile yerel session_index.jsonl içindeki kimlik/ad eşlemesi varsa sohbet adı gösterilir. Kayıt bulunamazsa ilişki doğrulanamadığı belirtilir. Oturum mesaj içerikleri çözümlenmez veya arayüze aktarılmaz.

Kendi package.json ve package-lock.json dosyaları bulunan node_modules klasöründe, yalnız kullanıcı o klasördeki “Bağımlılıkları temizle” eylemini seçerse temizlik önizlemesi açılır. Kurulum komutu kopyalanabilir. Manifestler ve kaynaklar korunur, temizlikten önce manifest değişimi denetlenir. Bu dosyalar internet/özel paket erişimi ve npm ci ile tekrar kurulabilir; yerel paket değişiklikleri geri gelmeyebilir. Çalışma ortamları ve tüm Codex klasörleri toplu silinmez.

62 testten 61'i geçti. Dosya sembolik bağlantısının başarılı oluşturulma testi, test oturumunun Windows yetkisi nedeniyle atlandı. Bu işlem yönetici yetkili uygulama oturumunda ayrıca doğrulanmalıdır. Bağlantı oluşturma hatasında orijinal dosyanın geri alınması ve doğrulanmış hedef kopyasının korunması test edildi. 43 JavaScript dosyasının sözdizimi kontrolü geçti.

Gizli Electron arayüzünde kişisel proje/uzantısız dosyaların etkin silme/taşıma düğmeleri, gerçek IPC ile bir taşıma, bir silme ve bir önbellek temizleme işlemi, eski temizlik kimliğinin reddi ve kalıcı geçmiş doğrulandı. ChatGPT/Codex sekmesi 1080 pikselde yatay taşma olmadan kontrol edildi. Tüm test verileri uygulamanın oluşturduğu geçici dosyalardır. Kullanıcının gerçek Codex verileri taşınmadı veya temizlenmedi.

Codex yerel veri ve kimlik bilgisi ayrımı için OpenAI'nin [gelişmiş yapılandırma](https://learn.chatgpt.com/docs/config-file/config-advanced) ve [kimlik doğrulama](https://learn.chatgpt.com/docs/auth) belgeleri esas alındı. Bilinmeyen dosyaların görevleri kesin olarak etiketlenmez.
