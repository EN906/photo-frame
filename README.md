# 照片調校 Photo Retune

> [!NOTE]
> **本專案已暫停開發，後續更新移至 [Luma 映室](https://luma-en906.idealhymn4096.chatgpt.site/)。**
> [照片調校舊版](https://en906.github.io/photo-frame/) 仍可使用，既有程式與下載連結繼續保留。兩站各自儲存偏好設定，切換前請先輸出正在編輯的照片。
>
> Development is paused. Updates continue at [Luma Studio](https://luma-en906.idealhymn4096.chatgpt.site/). The original site and downloads remain available.

原名：照片參數邊框 Photo Frame

免費的照片工具：替照片加上相機型號和光圈、快門、ISO 的邊框與浮水印，還能調散景、去掉玻璃反光、修復數位放大拍糊的照片。iPhone、Android、電腦都能用，照片不上傳。
A free photo tool: camera-settings (EXIF) frames and watermarks, an adjustable lens blur, glass reflection removal, plus AI repair for photos taken with digital zoom. Works on iPhone, Android and desktop; photos never leave your device.

**網址 Website：https://en906.github.io/photo-frame/** ｜ **Android App（APK）：[下載 Download](https://github.com/EN906/photo-frame/raw/main/download/photo-frame-android.apk)**

[中文](#中文) ｜ [English](#english)

---

## 中文

作者：EN906

替照片加上畫框，以及機型和光圈、ISO、快門等參數，也能事後調整散景、去掉玻璃反光，修復數位放大拍糊的照片。iPhone 用網頁就好，Android 可以裝 App 版（見下面的「Android App 版」），電腦用瀏覽器打開網址就能用。介面跟著系統語言切換：中文系統顯示繁體中文，其他語言顯示英文。加到 iPhone 主畫面後：

- 會像 App 一樣全螢幕打開
- 打開過一次就能離線使用
- 按「存到相簿」會直接跳出分享選單，存進「照片」
- 「散景」讓背景像用大光圈鏡頭拍的那樣模糊，光圈從 f/0.95 到 f/16 都能調。打開後人臉或前面的主體會整個保持清楚，背景變模糊；選錯了就改成「後面」，或直接點照片上要清楚的地方。清楚範圍、光斑的亮度和形狀，還有前面的東西要不要一起模糊，都可以改。判斷錯的地方可以手塗成清楚或模糊：塗的時候藍綠色標出會保持清楚的地方，筆刷從 0.5% 到 35%，手指旁邊有放大鏡，也能自動貼齊物體的邊緣；電線、欄杆這種細的東西，用 5% 以下的筆刷沿著它畫過去就會對準。塗錯了可以擦掉或退一筆。遠近是用 AI 從一張照片估計的，頭髮、鐵絲網、電線、玻璃和倒影比較容易出錯。網頁版第一次打開要下載約 25 MB 的模型，之後離線也能用。
- 「濾鏡」有 22 種模擬配方，另有原色。場景適應預設為 65%（「德味」這組為 25%），依照片明暗、飽和度與膚色微調。設成 0% 可用固定配方。濾鏡強度同時控制配方色彩、顆粒、光暈、暗角和自動日期戳。手動調色與「風格」獨立保留。
- 「德味」這組可選經典、生動、沉穩、濃郁、濃郁柔和與銀鹽黑白。人像可以先試濃郁柔和，夜景招牌可試底片組的夜燈柔暈。各款都是模擬的近似色調，和相機、底片廠商沒有關係。在 iPhone 上會直接用 Display P3 的顏色計算，色彩比較飽滿。
- 「風格」有 14 種色調（另有原樣）：膚色底調主要改變皮膚的底色，氛圍調整整張照片。每種都能再調亮暗、濃淡和強度。風格先套用，「濾鏡」分頁的濾鏡、微調和色彩分級再疊在上面，兩者可以一起用。
- 「濾鏡」裡的「色彩分級」可以分別替暗部、中間調和亮部加上顏色，亮度不變，像電影調色；青橙、暖陽、冷調電影、復古綠可以一鍵套用再微調。
- 「濾鏡」裡的「天空與地景」會自動找出天空（連到照片上緣、平滑，而且顏色或亮度像天空的區域，邊緣跟著山稜和屋頂），分開調整天空的曝光、雲層層次、飽和、色溫，以及地景的曝光和暖光；有戲劇天空、黃金時刻、清爽藍天三種起點，按住按鈕可以看天空範圍。室內的亮牆和天花板不算天空，照片裡找不到天空時不會調整，要用可以打開「不像天空也照樣調整」。模糊背景套用濾鏡時，背景裡的天空也會一起調整。
- 磨皮、柔光、底片感可以搭配顆粒使用。顆粒按明暗改變強度，與濾鏡顆粒取較強者。重複輸出相同尺寸與設定會保留相同顆粒位置。
- 「版面」有 6 種畫框：模糊背景、資訊條、35mm 底片條、CCD 相機螢幕（中間的對焦框可開關）、相紙、簡約邊框，各有自己的選項；打開右上角的開關才會加上畫框，關著時只輸出照片本身，而且是原圖大小
- 兩指、連點兩下或按「放大」可以放大預覽，最多 8 倍，放大後用一指移動；塗抹時用兩指。在「散景」裡點照片是選清楚的地方，要放大就用兩指或按鈕。
- 各張照片在目前工作階段保留自己的調整。按住預覽右下角可查看原圖。「按住看修復前」則保留其他色彩和版面效果。批次套用共通調整時，每張保留自己的選區、塗掉的倒影、AI 主體、修復倍率、筆畫保護、色噪、手震與眩光參數。
- 隔著玻璃拍的照片，用「修復」裡的「玻璃反光」處理。「自動去反光」找出玻璃蓋上的白霧、燈光光暈和淡的倒影再減掉，強度可以調。還看得到的招牌、燈和人影，用「塗掉倒影」塗起來，按「塗掉」後由 AI 依周圍的畫面補上。補上的內容是推測的，不是玻璃後面真正的樣子；範圍塗得比倒影稍大一點，效果比較好，不滿意可以退一筆重塗。網頁版第一次使用要下載模型，自動約 12 MB、塗掉約 27 MB，之後離線也能用。
- 「修復」的水面模式抑制反光並加強波紋，鏡面模式水平平滑水波。先點水岸線指定下方，再塗抹、擦除或退一筆。只要手繪可先「清空範圍」。無法還原完全過曝的水面。
- 同一張卡片的「倒影」會把水岸線上方的景物鏡射到下方，做出湖面倒影，可以調倒影強度和水波，也能用塗抹限定水面的範圍。這是合成的效果。
- 「修復」分頁也能修偏色（白平衡）：點一下照片上原本是白色的地方（或點皮膚），就會校正偏紫、偏藍、偏黃的顏色；遇到聖誕燈、霓虹燈這種混合光，可以只修被色光照到的地方，背景燈光的顏色保留；也有「自動」和色溫、色調滑桿
- 「數位放大修復」提供四種模式。拍招牌或文件先試「文字保真」，用「筆畫保護」調整平坦區域的降噪和筆畫邊緣的平滑程度。「保真」與「文字保真」都不啟用 AI。「自然」會視清晰度、照片尺寸與可用的鏡頭資料決定是否使用 AI，需要時混合 14% 到 46% 的 AI 亮度細節。「極限望遠」使用 80%，照片沒有放大過時降為 30%，避免細字變形。切換修復模式會重設這張照片的望遠參數及主體限制，保留調色與反光選區。
- iPhone 15 Pro Max 原圖的實際焦距可協助區分超廣角、主鏡頭和望遠，即使兩張照片的等效焦距相同也能分別判斷。沒有拍攝資料時，會依影像內容估算。畫面上的「修復倍率」代表演算法要處理的細節尺度，與拍攝倍率不同。自動去眩光只在較暗的場景中尋找集中光源，仍可手動試調「去眩光」。自動去手震只修夠明顯、整張照片都看得出來的手震，輕微的可以自己拉「去手震」。
- AI 需要可用的 WebGL 2 與本機模型。點「點選主體看原尺寸」比較局部細節，或限制 AI 作用範圍。處理結果可能含有錯誤紋理，重要文字請對照原圖。關閉輸出面板可在分塊之間停止 AI。
- 每個設定都能單獨還原：改過的項目旁邊會出現 ↺，每個區塊有「重設」，風格、濾鏡、文字、版面也能一次還原整頁，「輸出」裡也能把這張的所有調整一次還原；按錯了可以馬上按「復原」
- 預覽以縮圖即時運算，原尺寸比較只顯示望遠處理。大圖匯出時，細節還原和去手震會分段計算。原尺寸受瀏覽器可用畫布和記憶體限制，遇到輸出失敗可降低長邊或先關閉放大修復。
- 原圖具備相容資料時，輸出可保留拍攝資訊與位置。JPG 在調色、修復、加浮水印或 CCD 畫框後預設輸出 SDR。手動開啟沿用原 HDR 增益圖可能造成亮度不符。未重算 HDR，在網頁裡直接打開的 HEIC 檔也讀不到增益圖（iOS App 可以）。儲存前請確認成品列出的實際資訊。
- 長邊預設原圖。無框也可選 2048、3072 或 4096 像素，小於指定尺寸的無框照片維持原大小。加框時指定的尺寸包含外框。

照片只在手機上處理，不會上傳到任何地方。

### 網址

https://en906.github.io/photo-frame/

網站由 GitHub Pages 從 `gh-pages` 分支發布，`main` 分支放的是同一份檔案。

### 加到 iPhone 主畫面

1. 用 **Safari** 打開上面的網址。
2. 按「分享」→「加入主畫面」。如果有「以網頁 App 打開」的選項，保持開啟，再按「加入」。
3. 之後從主畫面的「照片調校」圖示打開，就是全螢幕的 App。

### 存照片

輸出後按「存到相簿」，再選「儲存影像」。一次輸出多張的話，可以按「全部存到相簿」一起存。

### iOS App（製作中）

`ios` 資料夾是 iPhone 和 iPad 的 App 專案，還沒上架。編輯畫面和網站是同一份網頁，有繁體中文和英文，跟著系統切換。選照片、存相簿、分享和工具列由 App 自己做，編到一半的照片也會留著，HEIC 照片的 HDR 也帶得進來。打開和安裝的方式在 [`ios/README.md`](ios/README.md)。

### Android App 版

目前的 1.4.1 版還是用原本的名稱「參數邊框」，介面只有中文。

1. 用 Android 手機點這裡下載：[photo-frame-android.apk](https://github.com/EN906/photo-frame/raw/main/download/photo-frame-android.apk)（1.4.1 版，約 4 MB）。
2. 打開下載的檔案。第一次會要你允許瀏覽器（或檔案管理員）「安裝不明應用程式」，允許後按「安裝」。需要 Android 10 以上。
3. 已經裝了 1.2 以後的版本，直接安裝就會更新，設定會留著。1.0 和 1.1 版要先解除安裝再裝：1.2 版起換了新的簽署金鑰，Android 不讓不同金鑰的版本直接覆蓋。解除安裝會清掉舊版 App 裡記住的設定、Logo 和浮水印圖片。

裝好以後，App 會自己認出這支手機的品牌和機型，範例照片和這支手機拍的照片都會直接帶出來。認錯了，到「照片」裡的「這支手機」改一次就好。別支手機拍的照片如果只寫型號代號，也會盡量換成一般看得懂的名稱。這些都在手機裡查，不會連網。

濾鏡、風格、畫框和修復都和打包當時的網頁版一樣，散景還沒有放進去。差別是「存到相簿」會直接存進相簿的「Pictures/參數邊框」，另外多一個「分享」按鈕，可以直接傳到 LINE、IG 或其他 App。不想安裝的話，用 Chrome 打開網址也能用，只是只能分享、不能直接存進相簿。

照片也可以從別的 App 傳進來：在相簿或相機 App 裡按「分享」選「參數邊框」，一次可以傳很多張；相簿的「編輯」/「用其他應用程式編輯」也看得到「參數邊框」。網頁版用 Chrome 安裝到主畫面（選單 →「安裝應用程式」或「加到主畫面」）後，「分享」選單裡一樣會有「照片調校」。

要確認 APK 是本人發布的：簽署憑證的 SHA-256 指紋是
`45:C4:B6:6F:17:6F:7F:BD:54:04:90:BF:1C:C2:91:65:E7:4C:0C:F4:9F:5C:87:A6:B7:29:DF:E3:0E:CA:00:93`。

### 更新

改了任何檔案，把 `sw.js` 第二行的 CACHE 名稱也改掉（例如在後面加 `-2`），再推到 `gh-pages` 分支（`main` 也一起更新）。手機上把 App 完全關掉、再打開，就會換成新版。

Android App 版是用同一份網頁打包的，打包方式在 [`android/README.md`](android/README.md)。App 版不會跟著網頁版一起更新，網頁版之後加的新功能，要等下次打包新的 APK 才會出現在 App 裡。

### 隱私

完整說明見[隱私權政策](https://en906.github.io/photo-frame/privacy.html)，網頁裡從「輸出」最下面也打得開。

- 網站本身是公開的，有網址的人都能用這個工具，但網站裡沒有你的任何照片或設定。
- 你的輸出設定、機型名稱、Logo 和浮水印圖片只存在你裝置上的這個 App 裡；網頁版和 Android App 不會記下照片和每張照片的調整，關掉就沒了。iOS App 會把編到一半的照片留在 App 裡，移除照片就會清掉。
- 輸出的檔案預設會寫入原圖的位置。要公開分享又不想透露地點，到「輸出」把「寫入位置」關掉。
- 數位放大修復、去玻璃反光和散景的 AI 模型放在網站裡，都是在你的裝置上算的，照片一樣不會上傳。
- Android App 版平常不需要任何權限：照片從系統的挑選畫面或你按「分享」傳進來，存檔用 Android 的相簿介面，不會讀你其他的照片。只有收到相機接力傳來的照片時，才會問一次能不能發通知（用來提醒你有新照片可以加框）。

### 授權

© 2026 EN906，保留所有權利。

- 歡迎任何人免費使用上面的網站處理自己的照片，做出來的照片屬於你自己。
- 如果想引用、修改或重新發布這個專案的程式碼、設計或濾鏡設定，請先到 [Issues](https://github.com/EN906/photo-frame/issues) 開一則留言聯絡我，取得同意後再使用。
- 完整條款見 [LICENSE](LICENSE)。下面列的第三方元件依各自的授權使用。

### 使用的開源元件

- exifr 7.1.3（MIT）：讀取照片的 EXIF
- stackblur-canvas 2.7.0（MIT）：背景模糊
- pico.js 和 facefinder 人臉偵測模型（MIT）：找出照片裡的人臉，讓磨皮只作用在皮膚上
- jpeg-js 0.4.4 解碼器（BSD-3-Clause，源自 pdf.js 的 Apache-2.0 程式）：精確讀出照片裡的 HDR 增益圖
- Real-ESRGAN 的 realesr-general-x4v3 模型權重（BSD-3-Clause，Xintao Wang）：數位放大修復的 AI 超解析；在瀏覽器裡用 WebGL 2 執行的程式是本專案自己寫的
- Depth Anything V2 Small 模型權重（Apache-2.0，Lihe Yang 等人）：散景用來估計遠近；權重轉成 8 位元，執行的程式也是本專案自己寫的
- PINTO0309 的 reflection-removal 模型權重（MIT，Katsuya Hyodo），內含 Meta 的 DINOv3 ViT-S/16（DINOv3 License）：自動去玻璃反光；權重轉成 4 位元，執行的程式也是本專案自己寫的
- LaMa 的 big-lama 模型權重（Apache-2.0，Roman Suvorov 等人）：塗掉倒影後補上畫面；權重轉成 4 位元，執行的程式也是本專案自己寫的
- certified-android-devices（MIT）：Android App 用來查手機名稱的清單
- Montserrat、Playfair Display、Bebas Neue、IBM Plex Mono：SIL Open Font License 1.1，取自 Fontsource

各元件的授權全文放在 `licenses` 資料夾，也可以看[開源授權頁](https://en906.github.io/photo-frame/licenses.html)。

---

## English

Author: EN906

Photo Retune adds a frame to your photos, along with the camera model and exposure details such as aperture, ISO and shutter speed. It can also blur the background after the fact, take reflections off photos shot through glass, and repair photos that came out mushy from digital zoom. On iPhone, just use the website; on Android you can install the app (see "Android app" below); on a computer, open the link in a browser. The interface follows your system language: Traditional Chinese on a Chinese system, English everywhere else. Once you add it to your iPhone home screen:

- It opens full screen, like an app
- It works offline after the first visit
- The save button opens the share sheet, so you can save straight to Photos
- Lens blur blurs the background as a fast lens would, anywhere from f/0.95 to f/16. Switch it on and a face, or the subject in front, stays sharp as a whole while the background blurs. If that is the wrong way round, choose Back, or tap whatever should be sharp. You can change how deep the sharp zone is, how bright the light spots are and their shape, and whether things in front blur too. Anything it got wrong can be painted sharp or blurred by hand: teal marks what stays sharp, the brush goes from 0.5% to 35%, a magnifier shows what is under your finger, strokes can snap to the edges of objects (a brush of 5% or less run along a cable or a railing keeps to it), and mistakes can be erased or undone. An AI model estimates the distances from the single photo, so hair, wire fences, cables, glass and reflections are where mistakes show up. The website downloads the model, about 25 MB, the first time; after that it works offline.
- Choose from 22 simulated looks plus Original. Scene adaptation defaults to 65% (25% for the rangefinder group) and responds to tone, saturation and skin-like colours. Set it to zero for the fixed recipe. Intensity includes the preset colour, grain, vignette, glow and automatic date stamp. Manual colour controls and Styles remain independent.
- The rangefinder group includes Classic, Vivid, Calm, Rich, Rich Soft and Silver Mono. Try Rich Soft for portraits or Night Halation in the film group for neon. All looks are simulated approximations with no connection to any camera or film maker. On iPhone they work directly in Display P3, so colours stay rich.
- The Style tab offers 14 colour styles plus the original: undertones mainly change the base colour of skin, and moods change the whole photo. Each has brightness, colour and strength controls. Styles are applied first; the looks, manual controls and colour grading in the Filter tab go on top, and the two can be combined.
- Colour grading in the Filter tab tints the shadows, midtones and highlights separately without changing brightness, like a film grade. Teal & Orange, Warm Sun, Cool Cinema and Vintage Green are one-tap starting points.
- Sky & Land in the Filter tab finds the sky automatically (smooth, joined to the top edge and sky-like in colour or brightness, with its edge following ridges and rooftops) and adjusts the sky's exposure, cloud detail, saturation and temperature apart from the land's exposure and warm light. Dramatic Sky, Golden Hour and Clear Blue are starting points, and a hold button shows the sky it found. Bright walls and ceilings do not count: a photo without a sky is left alone unless you turn on “Adjust even if it does not look like sky”. When the blurred background takes the filter, its sky is adjusted too.
- Combine skin smoothing, glow or film texture with grain. Grain responds to luminance, uses the stronger of the two settings and stays consistent across repeated exports of the same size.
- The Frame tab offers 6 styles: blurred background, an info bar, a 35mm film strip, a CCD camera screen (the focus box in the middle can be turned on or off), instant-photo paper and a simple border, each with its own options. A frame is added only when you turn on the switch at the top right; with it off, you export just the photo, at its original size
- Zoom into the preview with two fingers, a double tap or the Zoom button, up to 8 times, and move it with one finger; while painting, use two. In the Lens blur tab a tap chooses what is sharp, so zoom with two fingers or the button there
- Each photo keeps separate edits in this session. Hold the preview button to see the original. The repair comparison retains grading and framing. When copying edits, each target retains its own area, painted-out reflections, AI subject, zoom, stroke protection, chroma noise, shake and glare settings.
- For photos taken through glass, use Glass reflections in the Fix tab. Auto remove finds the haze, the glow of lamps and the faint reflections the glass added and takes them off, by as much as you like. Signs, lamps and figures you can still see can be painted over with Paint out; tap Remove and AI fills the spot in from its surroundings. What it fills in is a guess, not what was really behind the glass. Paint a little past the edges of the reflection, and undo and paint again if you do not like the result. The website downloads a model the first time, about 12 MB for auto and 27 MB for painting out; after that both work offline.
- Use Water to tame glare and retain ripples, or Mirror to smooth ripples horizontally. Tap the waterline to select the area below it. Paint, erase and undo strokes as needed. Clear the area first for a brush-only selection. Water that is blown out cannot be recovered.
- Reflection, on the same card, mirrors everything above the waterline into the area below it to make a lake reflection, with strength and wave controls; brush strokes can limit where the water is. It is a made-up effect.
- The Fix tab also corrects colour casts (white balance): tap a spot on the photo that should be white, or tap skin, to remove a purple, blue or yellow cast. Under mixed light, such as Christmas or neon lights, it can fix only the areas lit by the coloured light and keep the colour of the lights behind. There is also an automatic option and temperature and tint sliders
- For signs and documents, try Text. Adjust Protect strokes to smooth flat areas and follow existing strokes. Faithful and Text leave AI off. Natural uses image detail, size and available lens metadata to choose between no AI and a 14–46% luminance blend. Extreme uses 80%, or 30% if the photo was not enlarged, so fine print keeps its shape. Switching modes resets the photo’s zoom settings and AI subject limit while retaining grading and reflection masks.
- On iPhone 15 Pro Max originals, the physical focal length helps distinguish the ultra-wide, main and telephoto cameras even at the same equivalent focal length. Without EXIF, the app estimates blur from the image. The repair scale describes detail processing, separate from camera magnification. Automatic deglare looks for concentrated light sources in darker scenes. Manual deglare remains available. Shake is corrected automatically only when it is clear and shows across the whole photo; for slighter shake, move the Fix shake slider yourself.
- AI needs WebGL 2 and local model weights. Tap the subject for a full-size comparison or limit AI to the selected region. Check important text against the original, since AI can invent details. Closing the export panel stops AI between tiles.
- Each setting can be reset on its own: a ↺ button appears next to anything you've changed, each section has its own Reset button, the Style, Filter, Text and Frame tabs can each be reset as a whole, and the Export tab can reset all of one photo's adjustments at once. If you reset something by mistake, tap Undo right away
- The preview uses a smaller copy. The detail comparison isolates telephoto repairs. Large exports process detail and shake in strips. Canvas and memory limits vary by device. Reduce the long edge or disable AI if needed.
- Compatible inputs can retain EXIF and location. JPEG exports with edits, watermarks or CCD frames default to SDR. Reusing an original gain map after edits may change luminance. HDR is not recomputed. The website cannot read the gain map of a HEIC file; the iOS app can. Check the actual metadata listed at export.
- The long edge defaults to the original photo size. Unframed photos can be reduced to 2048, 3072 or 4096 pixels. Smaller unframed originals keep their size. For framed photos a selected long edge includes the frame.

Photos are processed only on your device and are never uploaded.

The Android app is still in Chinese only, under its old name 參數邊框 (Photo Frame). In that section, buttons are given with their Chinese label followed by the meaning.

### Website

https://en906.github.io/photo-frame/

The site is published with GitHub Pages from the `gh-pages` branch. The `main` branch holds the same files.

### Add it to your iPhone home screen

1. Open the link above in **Safari**.
2. Tap Share, then Add to Home Screen. If you see an "Open as Web App" option, leave it on, then tap Add.
3. From then on, open it from the Photo Retune icon on your home screen, and it runs as a full-screen app.

### Save photos

After exporting, tap Save to Photos, then choose Save Image. If you exported several photos at once, tap Save all to save them together.

### iOS app (in progress)

The `ios` folder holds the app for iPhone and iPad, in Traditional Chinese and English. It is not in the App Store yet. The editor is the same page as on the website, while the app itself takes care of choosing photos, saving to Photos, sharing and the toolbars, it keeps photos you have not finished, and it brings in the HDR of HEIC photos. See [`ios/README.md`](ios/README.md) (in Chinese) for how to open and install it.

### Android app

1. On your Android phone, download [photo-frame-android.apk](https://github.com/EN906/photo-frame/raw/main/download/photo-frame-android.apk) (version 1.4.1, about 4 MB).
2. Open the downloaded file. The first time, Android asks you to allow your browser (or file manager) to install unknown apps; allow it, then tap Install. Android 10 or later is required.
3. If you have version 1.2 or later, just install the new one over it; your settings stay. Uninstall version 1.0 or 1.1 first: from 1.2 on, the app is signed with a new key, and Android does not let an app signed with a different key install over the old one. Uninstalling clears the settings, logo and watermark image the old app remembered.

Once installed, the app finds out the brand and model of your phone by itself and shows them on the sample photo and on photos taken with it. If it gets them wrong, correct them once under 這支手機 (This phone) in the 照片 (Photo) tab. Photos from other phones that carry only a model code get the name people know where possible. All of this is looked up on the phone, without going online.

Filters, styles, frames and repair are the same as on the website when the app was packaged; Lens blur is not in it yet. What differs: 存到相簿 (Save to Photos) saves straight into Pictures/參數邊框 in your gallery, and a 分享 (Share) button sends a photo to LINE, Instagram or any other app. Without installing, the website also works in Chrome, but it can only share, not save straight into the gallery.

Photos can also come in from other apps: in a gallery or camera app, tap Share and pick 參數邊框, several photos at a time; galleries' Edit / Edit with another app list 參數邊框 too. If you install the website from Chrome (menu → Install app or Add to Home screen), Photo Retune appears in the Share menu as well.

To check that the APK is the one I published, the SHA-256 fingerprint of its signing certificate is
`45:C4:B6:6F:17:6F:7F:BD:54:04:90:BF:1C:C2:91:65:E7:4C:0C:F4:9F:5C:87:A6:B7:29:DF:E3:0E:CA:00:93`.

### Updating

Whenever you change any file, also change the CACHE name on line 2 of `sw.js` (for example, add `-2` to the end). Then push to the `gh-pages` branch and update `main` as well. On the phone, fully close the app and open it again to load the new version.

The Android app is built from the same web page; see [`android/README.md`](android/README.md). The app is not updated together with the website: new website features reach it with the next APK.

### Privacy

See the [privacy policy](https://en906.github.io/photo-frame/privacy.html#english) for details. It also opens from the bottom of the Export tab.

- The website is public, so anyone with the link can use the tool, but it contains none of your photos or settings.
- Your export settings, model names, logo and watermark image are stored only in the app on your own device. The website and the Android app do not keep your photos or their adjustments; they are gone when you close them. The iOS app keeps unfinished photos inside the app and clears them when you remove them.
- By default, exported files include the original photo's location. To share publicly without revealing where it was taken, turn off Write location in the Export tab.
- The AI models for Digital zoom repair, Glass reflections and Lens blur are part of the website, and all of them run on your device, so photos are still never uploaded.
- The Android app normally asks for no permissions: photos come in through the system picker or when you share them to it, and saving goes through Android's gallery interface, so it never reads your other photos. Only after a photo arrives from the camera hand-off does it ask, once, whether it may show notifications (to tell you a new photo is ready for a frame).

### License

© 2026 EN906. All rights reserved.

- Anyone is welcome to use the website above free of charge to process their own photos. The photos you create belong to you.
- If you want to quote, modify or redistribute this project's code, design or filter presets, please contact me first by opening an issue under [Issues](https://github.com/EN906/photo-frame/issues), and use them only after you get permission.
- See [LICENSE](LICENSE) for the full terms. The third-party components listed below are used under their own licenses.

### Open-source components used

- exifr 7.1.3 (MIT): reads photo EXIF data
- stackblur-canvas 2.7.0 (MIT): background blur
- pico.js and its facefinder face-detection cascade (MIT): find the faces in a photo so skin smoothing works only on skin
- jpeg-js 0.4.4 decoder (BSD-3-Clause, based on pdf.js code under Apache-2.0): reads the HDR gain map inside a photo exactly
- Real-ESRGAN's realesr-general-x4v3 model weights (BSD-3-Clause, Xintao Wang): the AI super-resolution behind Digital zoom repair; the code that runs it in the browser with WebGL 2 was written for this project
- Depth Anything V2 Small model weights (Apache-2.0, Lihe Yang et al.): estimate distances for Lens blur; the weights were converted to 8 bits, and the code that runs them was written for this project
- PINTO0309's reflection-removal model weights (MIT, Katsuya Hyodo), which contain DINOv3 ViT-S/16 by Meta (DINOv3 License): find reflections in glass; the weights were converted to 4 bits, and the code that runs them was written for this project
- LaMa's big-lama model weights (Apache-2.0, Roman Suvorov et al.): fill in what was painted out; the weights were converted to 4 bits, and the code that runs them was written for this project
- certified-android-devices (MIT): the list the Android app looks up phone names in
- Montserrat, Playfair Display, Bebas Neue and IBM Plex Mono: SIL Open Font License 1.1, from Fontsource

The full license text for each component is in the `licenses` folder and on the [open-source licences page](https://en906.github.io/photo-frame/licenses.html).
