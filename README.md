# Pocket Cards

Free business cards for your phone's wallet. Make one for each thing you do, as many as you like.

- Import the card you already have from a photo, image or PDF. The app trims it, reads it and fills in the details for you to check
- Or design a card in the app
- Works on iPhone and Android, and offline once installed
- Adds cards to Apple Wallet and Google Wallet
- QR code that saves your contact, or opens a web version of your card
- No account, ads, tracking or server. Cards stay on your phone.

## Install

Open the site on your phone.

- **iPhone:** in Safari, tap Share, then Add to Home Screen. Do this before making cards, because Safari can clear data kept only in a tab.
- **Android:** in Chrome, tap Install, or open the menu and choose Add to Home screen.

## Add a card to your wallet

The app saves an image of the card with its QR code, and your wallet turns it into a pass.

- **iPhone (iOS 27, iPhone 15 Pro or newer):** open the image in Photos, tap Info or swipe up, then tap Add Pass to Wallet.
- **Other iPhones with iOS 27:** in Wallet, tap +, Create a Pass, Create Pass Manually, then scan the card's QR code from another screen.
- **Android:** in Google Wallet, tap Add to Wallet, then Everything else, and choose the image. Google doesn't offer this in every country.

### One-tap Google Wallet (optional)

If you have your own Google Wallet issuer account, connect it in Settings. Passes are signed on your phone with your key. The key is stored so that it can't be read back out, and it isn't included in backups. Until Google approves the account, passes are marked [TEST ONLY] and only the account's own users and testers can add them.

## Host your own copy

It's a folder of plain files with no build step. Put it on any HTTPS host, such as GitHub Pages or Netlify.

To try it on a computer:

    python3 -m http.server 8000

After changing files, raise the number in `CACHE` in `sw.js` so installed copies pick up the change together.

## Good to know

- The web version of a card is stored entirely in its link, after the `#`. The host never receives it, but anyone with the link can read it.
- Apple Wallet and Google Wallet draw passes in their own style, so an imported card looks exact in the app and in the saved picture, not on the pass itself.
- The web version shows your details in one of the app's designs. An imported card is too big to fit in a link.
- Cards are read on the phone, in English and Greek. The reader (about 7 MB) downloads the first time a card is imported, then works offline. Accented letters from other languages may need correcting.
- Editing a card doesn't change a pass that is already in a wallet. Add the new version and remove the old one.
- QR codes that open the web card depend on the site staying at the same address. Codes that save a contact don't.

## Licence

MIT, see [LICENSE](LICENSE). QR codes use [qrcode-generator](https://github.com/kazuhikoarase/qrcode-generator) by Kazuhiko Arase (MIT). Cards are read with [Tesseract.js](https://github.com/naptha/tesseract.js) (Apache 2.0) and [jsQR](https://github.com/cozmo/jsQR) (Apache 2.0). PDFs open with [PDF.js](https://github.com/mozilla/pdf.js) (Apache 2.0). The fonts Commissioner, Literata and JetBrains Mono are under the SIL Open Font License; see `fonts/`.
