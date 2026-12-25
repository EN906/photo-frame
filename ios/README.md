# 照片調校 iOS App

英文系統顯示的名稱是 Photo Retune。

用 Xcode 26 以上打開 `PhotoFrame.xcodeproj` 就能編譯，不需要另外安裝套件。最低支援 iOS 17，iPhone 和 iPad 都能用。

編輯畫面用的是 repo 根目錄的 `index.html`，和網站是同一份；`vendor`、`fonts`、`licenses` 和兩個說明頁也直接從根目錄包進 App。網頁改好，App 重新編譯就會跟著更新。

## App 自己做的部分

- 上下的工具列、分頁和輸出畫面都是原生的，網頁裡對應的部分會自動藏起來（`index.html` 裡找 `APP`）。
- 選照片用系統的挑選畫面，不需要權限。拿到的是原檔，HEIC、RAW 由 App 轉成 JPEG，日期、相機、位置和 HDR 增益圖都會帶進去（見 `GainMap.swift`）。
- 輸出後直接存進相簿，日期和位置照原本的排，也可以分享到其他 App。預覽會用 HDR 顯示。
- 其他 App 可以把照片分享進來，也可以用捷徑 App 的「加入照片」。
- 正在編輯的照片和調整會留在 App 裡。系統為了記憶體把頁面關掉時會自動復原，下次打開也能接著做。
- 介面有繁體中文和英文，跟著系統切換，也可以在 iOS 設定裡單獨改這個 App 的語言；系統是其他語言時顯示英文。App 自己的文字放在各個 `.xcstrings`，網頁的英文在 `vendor/lang-en.js`。
- 不連網路。網頁由 App 內建的 `pframe://` 提供，見 `PageServer.swift`；放大修復、去玻璃反光和散景的模型也都包在裡面。

## 裝到自己的 iPhone

需要 M1 以後的 Mac 和 macOS 26.6 以上，這是 Xcode 27 的要求。空間留 40 GB 左右比較保險。

1. 從 Mac 的 App Store 安裝 Xcode。第一次打開時勾選 iOS，等它下載完。
2. 在 Xcode 的 Settings → Apple Accounts 登入自己的 Apple 帳號。
3. 下載這個專案（Code → Download ZIP）並解壓縮，打開 `ios/PhotoFrame.xcodeproj`。
4. 左邊選最上面的 PhotoFrame，在 Signing & Capabilities 幫 PhotoFrame 和 PhotoFrameShare 兩個 target 選自己的 Team。
5. 用線接上 iPhone，手機按「信任」。從 Xcode 上方選裝置的選單打開 Manage Devices，選自己的手機，看到 Pair 就按。再到手機的「設定 → 隱私權與安全性」打開「開發者模式」，手機會重新開機。
6. 上方選自己的手機，按執行。手機說不信任開發者的話，到「設定 → 一般 → VPN 與裝置管理」信任自己的帳號，再按一次執行。

用免費的 Apple 帳號也可以，但裝好的 App 七天後會失效，要重新裝一次。

## 更新到新版

App 裝好之後不會自己更新，要從 Mac 再裝一次。重新下載 ZIP，解壓縮後打開新資料夾裡的 `ios/PhotoFrame.xcodeproj`，照上面第 4 步選好 Team，接上手機按執行。新版會直接蓋過舊的，設定和編輯到一半的照片都會留著。

不想每次重選 Team 的話，可以留著原本的資料夾，只換掉裡面的檔案：打開「終端機」，輸入 `cd` 和一個空格，把資料夾拖進視窗按 Enter，再貼上這一行按 Enter，然後回 Xcode 按執行。

```
curl -L https://github.com/EN906/photo-frame/archive/refs/heads/main.tar.gz | tar -xzf - --strip-components 1 --exclude '*.pbxproj'
```

這一行不會動到專案檔，所以選好的 Team 會留著。專案檔本身有改的時候（上一次是 2026-12-23）要重新下載 ZIP。

## 開發版

Debug 版的 Bundle ID 結尾是 `.dev`，不會占用正式版的 `io.github.en906.photoframe`。要改的話，改專案設定裡的 `PF_BUNDLE_ID`，其他地方會一起變。

## 測試

`PhotoFrameTests` 在 App 裡跑真的網頁，檢查加照片、輸出的檔案內容、HEIC 轉檔、HDR、散景、去玻璃反光和復原；`PhotoFrameUITests` 照使用者的操作走一遍並截圖。想拿自己的照片試，放進 Mac 的 `/tmp/photoframe-samples` 再跑測試就會一起檢查，照片不會進 repo。推到 `ios` 分支時，GitHub 會自動在 iOS 18 和 27 的模擬器上跑（`.github/workflows/ios.yml`）。
