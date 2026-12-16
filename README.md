# 照片參數邊框 Photo Frame

免費的照片工具：替照片加上相機型號和光圈、快門、ISO 的邊框與浮水印，還能修復數位放大拍糊的照片。iPhone、Android、電腦都能用，照片不上傳。
A free photo tool: camera-settings (EXIF) frames and watermarks, plus AI repair for photos taken with digital zoom. Works on iPhone, Android and desktop; photos never leave your device.

**網址 Website：https://en906.github.io/photo-frame/** ｜ **Android App（APK）：[下載 Download](https://github.com/EN906/photo-frame/raw/main/download/photo-frame-android.apk)**

[中文](#中文) ｜ [English](#english)

---

## 中文

作者：EN906

替照片加上畫框，以及機型和光圈、ISO、快門等參數，也能修復數位放大拍糊的照片。iPhone 用網頁就好，Android 可以裝 App 版（見下面的「Android App 版」），電腦用瀏覽器打開網址就能用。加到 iPhone 主畫面後：

- 會像 App 一樣全螢幕打開
- 打開過一次就能離線使用
- 按「存到相簿」會直接跳出分享選單，存進「照片」
- 內建 21 種濾鏡（電影暖橙、日系灰霧、徠卡風、底片、CCD 等），可微調顆粒、暗角、光暈，也能加日期戳記
- 「徠卡風」有 5 種：經典、生動、M10-R、M9、M3（黑白），是專為 iPhone 照片調的徠卡色調，用 iPhone 拍的照片效果最準。這些是近似效果，不是徠卡的演算法；目前只有網頁版有
- 「風格」分頁有 iPhone 16 起的 15 種攝影風格：6 種膚色底調（標準、琥珀色、金色、玫瑰金色、中性、玫瑰冷色）和 9 種氛圍風格（鮮豔、自然、夢幻光芒、戲劇、寧靜、溫馨、空靈、黑白柔和、黑白鮮明）。可以像 iPhone 一樣在調色盤上拖曳，調整色調（亮暗）和顏色（濃淡），也能調強度
- 「風格」分頁也有 iPhone 18 Pro 的質感：柔膚（自然的美顏，會先找出照片裡的人臉，只柔化皮膚）、光暈、底片，以及顆粒。攝影風格和質感都是照 Apple 的說明做的近似效果，不是 Apple 的演算法
- 「版面」有 6 種畫框：模糊背景、徠卡風資訊條、35mm 底片條、CCD 相機螢幕、拍立得、簡約邊框，各有自己的選項；打開右上角的開關才會加上畫框，關著時只輸出照片本身，而且是原圖大小
- 每張照片的調整是分開的：新加進來的照片都從原圖、沒有畫框開始，切換照片時各自保留。想讓其他張跟某一張一樣，到「照片」按「把這張的調整套用到其他張」
- 「修復」分頁專門救被水面、玻璃反光或霧氣弄得發白的照片：按「自動修復」就會去霧，也能自己調整去霧、亮部、暗部、清晰度和鮮豔度；長按「按住看原圖」可以和原圖比較，調好的修復也能套用到全部照片
- 「修復」分頁也能修偏色（白平衡）：點一下照片上原本是白色的地方（或點皮膚），就會校正偏紫、偏藍、偏黃的顏色；遇到聖誕燈、霓虹燈這種混合光，可以只修被色光照到的地方，背景燈光的顏色保留；也有「自動」和色溫、色調滑桿
- 「修復」分頁最上面是「數位放大修復」：放大到超過鏡頭倍率拍的照片（數位變焦），常常糊成一片、像水彩畫。按「一鍵修復」會先量出這張大概等於放大了幾倍，再用 AI 超解析（Real-ESRGAN）把輪廓和紋理重新畫出來，「修復倍率」可以自己調；同一張卡片還有細節還原、去手震、去眩光。AI 是「補畫」細節：招牌上很小的字可能會被畫成像字、但不是原本的字，要知道原本寫什麼，請以原圖為準。這項需要瀏覽器支援 WebGL 2（近幾年的 iPhone、Android 手機和電腦都可以），大照片會處理比較久
- 每個設定都能單獨還原：改過的項目旁邊會出現 ↺，每個區塊有「重設」，風格、濾鏡、文字、版面也能一次還原整頁，「輸出」裡也能把這張的所有調整一次還原；按錯了可以馬上按「復原」
- 讀進照片和輸出時都保持清晰：Safari 原本會把大照片先縮小再放大，現在避開了，2400 萬像素的照片也一樣清楚
- 輸出的檔案會帶上原圖的拍攝日期、相機和鏡頭資訊、位置，存進相簿後會照拍攝時間排；iPhone 照片的 HDR（讓亮部在 iPhone 螢幕上更亮的資訊）也會留在 JPG 裡，加了畫框也一樣。挑照片畫面上的「選項」可以拿掉位置，要帶位置就讓「位置」保持打開（Android 挑照片時，系統通常會先把位置拿掉，所以多半帶不出位置）。這三樣都能在「輸出」裡分別關掉
- 輸出時照片保持原圖的每個像素：「輸出」的長邊預設是「原圖」，加了畫框也一樣，畫框加在照片外面。4800 萬像素這種特別大的照片會縮到約 4000 萬像素，免得 iPhone 記憶體不夠讓 App 重新載入。想要小一點的檔案，長邊可以改成 2048、3072 或 4096

照片只在手機上處理，不會上傳到任何地方。

### 網址

https://en906.github.io/photo-frame/

網站由 GitHub Pages 從 `gh-pages` 分支發布，`main` 分支放的是同一份檔案。

### 加到 iPhone 主畫面

1. 用 **Safari** 打開上面的網址。
2. 按「分享」→「加入主畫面」。如果有「以網頁 App 打開」的選項，保持開啟，再按「加入」。
3. 之後從主畫面的「參數邊框」圖示打開，就是全螢幕的 App。

### 存照片

輸出後按「存到相簿」，再選「儲存影像」。一次輸出多張的話，可以按「全部存到相簿」一起存。

### Android App 版

1. 用 Android 手機點這裡下載：[photo-frame-android.apk](https://github.com/EN906/photo-frame/raw/main/download/photo-frame-android.apk)（1.3 版，約 3 MB）。
2. 打開下載的檔案。第一次會要你允許瀏覽器（或檔案管理員）「安裝不明應用程式」，允許後按「安裝」。需要 Android 10 以上。
3. 裝過 1.0 或 1.1 版的話，要先解除安裝舊版再裝：1.2 版起換了新的簽署金鑰，Android 不讓不同金鑰的版本直接覆蓋。解除安裝會清掉舊版 App 裡記住的設定、Logo 和浮水印圖片。

App 版目前停在 1.3 版、暫停更新，之後的新功能（例如「徠卡風」的 5 種濾鏡）先只加在網頁版；1.3 版照常能用。App 版和網頁版的差別是「存到相簿」會直接存進相簿的「Pictures/參數邊框」，另外多一個「分享」按鈕，可以直接傳到 LINE、IG 或其他 App。不想安裝的話，用 Chrome 打開網址也能用，只是只能分享、不能直接存進相簿。

照片也可以從別的 App 傳進來（1.3 版起）：在相簿或相機 App 裡按「分享」選「參數邊框」，一次可以傳很多張；相簿的「編輯」/「用其他應用程式編輯」也看得到「參數邊框」。網頁版用 Chrome 安裝到主畫面（選單 →「安裝應用程式」或「加到主畫面」）後，「分享」選單裡一樣會有「參數邊框」。

要確認 APK 是本人發布的：簽署憑證的 SHA-256 指紋是
`45:C4:B6:6F:17:6F:7F:BD:54:04:90:BF:1C:C2:91:65:E7:4C:0C:F4:9F:5C:87:A6:B7:29:DF:E3:0E:CA:00:93`。

### 更新

改了任何檔案，把 `sw.js` 第二行的 CACHE 名稱也改掉（例如在後面加 `-2`），再推到 `gh-pages` 分支（`main` 也一起更新）。手機上把 App 完全關掉、再打開，就會換成新版。

Android App 版是用同一份網頁打包的，打包方式在 [`android/README.md`](android/README.md)。App 版目前暫停更新，網頁版的新功能要等重新打包後才會出現在 App 裡。

### 隱私

- 網站本身是公開的，有網址的人都能用這個工具，但網站裡沒有你的任何照片或設定。
- 你的輸出設定、機型名稱、Logo 和浮水印圖片只存在你手機上的這個 App 裡；照片和每張照片的調整不會被記下來，關掉 App 就沒了。
- 輸出的檔案預設會寫入原圖的位置。要公開分享又不想透露地點，到「輸出」把「寫入位置」關掉。
- 數位放大修復的 AI 模型放在網站裡，修復也是在你的裝置上算的，照片一樣不會上傳。
- Android App 版平常不需要任何權限：照片從系統的挑選畫面或你按「分享」傳進來，存檔用 Android 的相簿介面，不會讀你其他的照片。只有收到相機接力傳來的照片時，才會問一次能不能發通知（用來提醒你有新照片可以加框）。

### 授權

© 2026 EN906，保留所有權利。

- 歡迎任何人免費使用上面的網站處理自己的照片，做出來的照片屬於你自己。
- 如果想引用、修改或重新發布這個專案的程式碼、設計或濾鏡設定，請先到 [Issues](https://github.com/EN906/photo-frame/issues) 開一則留言聯絡我，取得同意後再使用。
- 完整條款見 [LICENSE](LICENSE)。下面列的第三方元件依各自的授權使用。

### 使用的開源元件

- exifr 7.1.3（MIT）：讀取照片的 EXIF
- stackblur-canvas 2.7.0（MIT）：背景模糊
- pico.js 和 facefinder 人臉偵測模型（MIT）：找出照片裡的人臉，讓柔膚只作用在皮膚上
- jpeg-js 0.4.4 解碼器（BSD-3-Clause，源自 pdf.js 的 Apache-2.0 程式）：精確讀出照片裡的 HDR 增益圖
- Real-ESRGAN 的 realesr-general-x4v3 模型權重（BSD-3-Clause，Xintao Wang）：數位放大修復的 AI 超解析；在瀏覽器裡用 WebGL 2 執行的程式是本專案自己寫的
- Montserrat、Playfair Display、Bebas Neue、IBM Plex Mono：SIL Open Font License 1.1，取自 Fontsource

各元件的授權全文放在 `licenses` 資料夾。

---

## English

Author: EN906

Photo Frame adds a frame to your photos, along with the camera model and exposure details such as aperture, ISO and shutter speed, and it can repair photos that came out mushy from digital zoom. On iPhone, just use the website; on Android you can install the app (see "Android app" below); on a computer, open the link in a browser. Once you add it to your iPhone home screen:

- It opens full screen, like an app
- It works offline after the first visit
- The save button opens the share sheet, so you can save straight to Photos
- It includes 21 filters (warm cinematic, faded Japanese style, Leica style, film, CCD and more), with adjustable grain, vignette and glow, plus an optional date stamp
- The 徠卡風 (Leica style) group has 5 Leica-style looks tuned for iPhone photos: 經典 (Classic), 生動 (Vivid), M10-R, M9 and M3 (black and white). They work best on photos taken with an iPhone. They are approximations, not Leica's own processing. For now they are on the website only
- The 風格 (Style) tab has the 15 Photographic Styles from iPhone 16 onward: 6 skin undertones (Standard, Amber, Gold, Rose Gold, Neutral, Cool Rose) and 9 moods (Vibrant, Natural, Luminous, Dramatic, Quiet, Cozy, Ethereal, Muted B&W, Stark B&W). As on iPhone, drag on the pad to adjust tone (lighter or darker) and color (paler or richer), and set the strength
- The 風格 tab also has the iPhone 18 Pro textures: Soft Skin (a natural beauty effect that first finds the faces in the photo and smooths only skin), Glow and Film, plus grain. The styles and textures are approximations based on Apple's descriptions, not Apple's own processing
- The 版面 (Layout) tab offers 6 frame styles: blurred background, a Leica-style info bar, a 35mm film strip, a CCD camera screen, an instant photo and a simple border, each with its own options. A frame is added only when you turn on the switch at the top right; with it off, you export just the photo, at its original size
- Each photo keeps its own adjustments: a newly added photo starts as the original, with no frame, and switching photos keeps each one's changes. To make the other photos match one, open the 照片 (Photo) tab and tap 把這張的調整套用到其他張 (Apply this photo's adjustments to the others)
- The 修復 (Repair) tab rescues photos washed out by glare off water or glass, or by haze: tap 自動修復 (Auto Repair) to remove the haze, or adjust dehaze, highlights, shadows, clarity and vibrance yourself. Press and hold 按住看原圖 (Hold to See Original) to compare with the original, and apply the same repair to all your photos at once
- The 修復 tab also fixes colour casts (white balance): tap a spot on the photo that should be white, or tap skin, to remove a purple, blue or yellow cast. Under mixed light, such as Christmas or neon lights, it can fix only the areas lit by the coloured light and keep the colour of the lights behind. There is also an automatic option and temperature and tint sliders
- At the top of the 修復 tab is 數位放大修復 (Digital Zoom Repair): photos zoomed in past the lens's own range often come out smeared, like a watercolour. Tap 一鍵修復 (One-Tap Repair) and the app first measures roughly how far the photo was zoomed, then uses AI super-resolution (Real-ESRGAN) to redraw edges and texture; you can set the 修復倍率 (repair strength) yourself. The same card also has detail recovery, shake removal and glare removal. The AI redraws detail it cannot see: very small text on signs may come out looking like writing but not the original words, so check the original photo when the exact text matters. It needs a browser with WebGL 2 (recent iPhones, Android phones and computers have it), and large photos take longer
- Each setting can be reset on its own: a ↺ button appears next to anything you've changed, each section has its own 重設 (Reset) button, the style, filter, text and layout tabs can each be reset as a whole, and the 輸出 (Export) tab can reset all of one photo's adjustments at once. If you reset something by mistake, tap 復原 (Undo) right away
- Photos stay sharp when they are read in and exported: Safari used to shrink large photos and enlarge them again, which the app now avoids, so 24-megapixel photos stay as sharp as smaller ones
- Exports carry the original photo's date, camera and lens details and location, so saved copies sort by when they were taken; the HDR information in iPhone photos (which makes highlights brighter on an iPhone screen) is kept in JPG exports too, frame or not. The iPhone photo picker's Options menu can remove location; to keep it, leave Location turned on there (Android's photo picker usually removes location before the app sees the photo, so it usually cannot be kept there). Each of the three can be turned off in the 輸出 (Export) tab
- Exports keep every pixel of the original photo: the 長邊 (long edge) setting in the 輸出 (Export) tab defaults to 原圖 (original), even with a frame, which is added around the photo. Very large photos, such as 48-megapixel ones, are reduced to about 40 megapixels so the iPhone does not run out of memory and reload the app. For smaller files, set the long edge to 2048, 3072 or 4096

Photos are processed only on your device and are never uploaded.

The app's interface is in Traditional Chinese. The steps below give each button's on-screen Chinese label, followed by its meaning in parentheses.

### Website

https://en906.github.io/photo-frame/

The site is published with GitHub Pages from the `gh-pages` branch. The `main` branch holds the same files.

### Add it to your iPhone home screen

1. Open the link above in **Safari**.
2. Tap Share, then Add to Home Screen. If you see an "Open as Web App" option, leave it on, then tap Add.
3. From then on, open it from the 參數邊框 (Photo Frame) icon on your home screen, and it runs as a full-screen app.

### Save photos

After exporting, tap 存到相簿 (Save to Photos), then choose Save Image. If you exported several photos at once, tap 全部存到相簿 (Save All to Photos) to save them together.

### Android app

1. On your Android phone, download [photo-frame-android.apk](https://github.com/EN906/photo-frame/raw/main/download/photo-frame-android.apk) (version 1.3, about 3 MB).
2. Open the downloaded file. The first time, Android asks you to allow your browser (or file manager) to install unknown apps; allow it, then tap Install. Android 10 or later is required.
3. If you installed version 1.0 or 1.1, uninstall it first: from 1.2 on, the app is signed with a new key, and Android does not let an app signed with a different key install over the old one. Uninstalling clears the settings, logo and watermark image the old app remembered.

The app is staying at version 1.3 for now: updates to it are paused, and new features, such as the five 徠卡風 (Leica style) filters, come to the website only. Version 1.3 keeps working as before. How the app differs from the website: 存到相簿 (Save to Photos) saves straight into Pictures/參數邊框 in your gallery, and a 分享 (Share) button sends a photo to LINE, Instagram or any other app. Without installing, the website also works in Chrome, but it can only share, not save straight into the gallery.

Photos can also come in from other apps (from 1.3 on): in a gallery or camera app, tap Share and pick 參數邊框, several photos at a time; galleries' Edit / Edit with another app list 參數邊框 too. If you install the website from Chrome (menu → Install app or Add to Home screen), 參數邊框 appears in the Share menu as well.

To check that the APK is the one I published, the SHA-256 fingerprint of its signing certificate is
`45:C4:B6:6F:17:6F:7F:BD:54:04:90:BF:1C:C2:91:65:E7:4C:0C:F4:9F:5C:87:A6:B7:29:DF:E3:0E:CA:00:93`.

### Updating

Whenever you change any file, also change the CACHE name on line 2 of `sw.js` (for example, add `-2` to the end). Then push to the `gh-pages` branch and update `main` as well. On the phone, fully close the app and open it again to load the new version.

The Android app is built from the same web page; see [`android/README.md`](android/README.md). Updates to the app are paused for now, so new website features reach the app only when it is rebuilt.

### Privacy

- The website is public, so anyone with the link can use the tool, but it contains none of your photos or settings.
- Your export settings, model names, logo and watermark image are stored only in the app on your own phone. Your photos and each photo's adjustments are not kept, and are gone when you close the app.
- By default, exported files include the original photo's location. To share publicly without revealing where it was taken, turn off 寫入位置 (Write location) in the 輸出 (Export) tab.
- The AI model for 數位放大修復 (Digital Zoom Repair) is part of the website, and the repair also runs on your device, so photos are still never uploaded.
- The Android app normally asks for no permissions: photos come in through the system picker or when you share them to it, and saving goes through Android's gallery interface, so it never reads your other photos. Only after a photo arrives from the camera hand-off does it ask, once, whether it may show notifications (to tell you a new photo is ready for a frame).

### License

© 2026 EN906. All rights reserved.

- Anyone is welcome to use the website above free of charge to process their own photos. The photos you create belong to you.
- If you want to quote, modify or redistribute this project's code, design or filter presets, please contact me first by opening an issue under [Issues](https://github.com/EN906/photo-frame/issues), and use them only after you get permission.
- See [LICENSE](LICENSE) for the full terms. The third-party components listed below are used under their own licenses.

### Open-source components used

- exifr 7.1.3 (MIT): reads photo EXIF data
- stackblur-canvas 2.7.0 (MIT): background blur
- pico.js and its facefinder face-detection cascade (MIT): find the faces in a photo so Soft Skin works only on skin
- jpeg-js 0.4.4 decoder (BSD-3-Clause, based on pdf.js code under Apache-2.0): reads the HDR gain map inside a photo exactly
- Real-ESRGAN's realesr-general-x4v3 model weights (BSD-3-Clause, Xintao Wang): the AI super-resolution behind 數位放大修復 (Digital Zoom Repair); the code that runs it in the browser with WebGL 2 was written for this project
- Montserrat, Playfair Display, Bebas Neue and IBM Plex Mono: SIL Open Font License 1.1, from Fontsource

The full license text for each component is in the `licenses` folder.
