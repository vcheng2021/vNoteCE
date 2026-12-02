
# Privacy Policy — vNote

**Effective date:** December 2, 2026

vNote ("the extension") is a Chrome Extension (Manifest V3) that lets you capture visible areas of any webpage (Rectangle, Freeform, or Window mode), annotate them with highlights, shapes, or text notes, and copy or download the result as a PNG image.

This privacy policy explains what information the extension accesses, how it is used, and who it is shared with.

## 1. No data is transmitted off your device

The extension does **not** collect, transmit, upload, or share any personal information with any external server or third party. All image capture, annotation, and clipboard/download operations happen entirely within your browser on your device.

## 2. Data the extension accesses

| Data type | Source | How it is used | Transmitted? |
|---|---|---|---|
| Screenshot of visible tab | `chrome.tabs.captureVisibleTab` API | Cropped per your selection and shown in the side panel for annotation | No |
| Page content visible in screenshot | Screen pixels captured by Chrome | Used as the source image for your capture and annotations | No |
| Clipboard content | Clipboard API (write-only) | The annotated image is written to your system clipboard when you click Copy | No |
| Default capture mode | `chrome.storage.local` | Remembers your preferred capture mode (Rectangle/Freeform/Window) between sessions | No |

The extension does **not** access your browsing history, cookies, passwords, form data, or any content beyond the visible tab screenshot you explicitly request.

## 3. How captured images are handled

- When you click the extension icon, Chrome captures the current tab's visible area as a PNG image. The image data remains in your browser's memory.
- You draw a selection (Rectangle, Freeform, or Window) over that image. The cropped result and any annotations (highlights, shapes, text) are rendered on an HTML5 canvas in the side panel.
- When you click **Copy**, the annotated image is written to your system clipboard via the Clipboard API.
- When you click **Download**, your browser saves the annotated image to your downloads folder.
- The extension does **not** save copies of captures to its own storage, does not sync them, and does not retain them after you close the side panel or start a new capture.

## 4. Local storage

The only data persisted is your **default capture mode preference** (Rectangle, Freeform, or Window), saved via Chrome's `chrome.storage.local` API on your device. This is used solely to remember your choice between sessions. No other data is written to disk.

## 5. Third parties

The extension does not integrate with any third-party services, analytics providers, advertising networks, or APIs. It makes no network requests of any kind.

## 6. Children's privacy

The extension does not knowingly collect any personal information from children or anyone else.

## 7. Data safety declaration (Chrome Web Store)

When publishing to the Chrome Web Store, declare in the Developer Console **Data safety** section:

- **Does this extension collect or share user data?** No
- **Does this extension handle sensitive user data?** It accesses visible page content via screenshot capture, but does not transmit or store it off-device
- **Is all user data processed locally on device?** Yes
- **Does this extension use weak encryption?** No encryption is used (no data is transmitted)

## 8. Changes to this policy

We may update this privacy policy from time to time. If we make material changes, the updated policy will be published here.

## 9. Contact

If you have questions about this privacy policy or the extension, contact us through the Chrome Web Store listing for vNote.

---
*This privacy policy applies to the vNote Chrome Extension only.*
