# Changelog

## [0.3.2](https://github.com/pkhsaxena/berglas-ui/compare/v0.3.1...v0.3.2) (2026-12-31)


### Bug Fixes

* **server:** drop 'unsafe-inline' from the CSP's style-src ([5850aa0](https://github.com/pkhsaxena/berglas-ui/commit/5850aa0e0619b5e4731b3bafccc444f653fc750e))
* **server:** send the security headers on a refused Host too ([2536690](https://github.com/pkhsaxena/berglas-ui/commit/253669050a28991dfb2427138737ad9d185af52d))
* **ui:** menu commands for Settings, the command palette and find no longer act on a screen's old open or closed state ([5556d53](https://github.com/pkhsaxena/berglas-ui/commit/5556d53a0917068f6ed6888153df6f546a7b9bbf))

## [0.3.1](https://github.com/pkhsaxena/berglas-ui/compare/v0.3.0...v0.3.1) (2026-12-19)


### Bug Fixes

* **release:** attach the files before the release is published ([#31](https://github.com/pkhsaxena/berglas-ui/issues/31)) ([64d5354](https://github.com/pkhsaxena/berglas-ui/commit/64d5354d7947cb2b3a0b56f0a5e748346024ce8e))

## [0.3.0](https://github.com/pkhsaxena/berglas-ui/compare/v0.2.0...v0.3.0) (2026-12-19)


### Features

* copy diagnostics for a bug report ([6bda7db](https://github.com/pkhsaxena/berglas-ui/commit/6bda7db95c950d2fc8dccda4c3b549455c6b6bab))
* **install:** ask for the Google credentials file, with Tab completion ([85d154f](https://github.com/pkhsaxena/berglas-ui/commit/85d154fd8105041465c106815f152fba01cac3a0))
* name the IAM role a refused permission needs ([5ae34c7](https://github.com/pkhsaxena/berglas-ui/commit/5ae34c792e4898dc6e8453b1079b8f95ec34fe2c))
* **ui:** copy selected .env rows as KEY=value lines ([1ce2337](https://github.com/pkhsaxena/berglas-ui/commit/1ce233798761137f8263ed8ac400ceca0baf9913))
* **ui:** duplicate a secret into any writable source ([06805ea](https://github.com/pkhsaxena/berglas-ui/commit/06805eafab0f3f59076dd534c83dd0a873e16f8d))
* **ui:** list removed keys under Updates in the edit review, with Restore ([796e77b](https://github.com/pkhsaxena/berglas-ui/commit/796e77be7c81a17dcecb89419b45da832182c193))
* **ui:** show the open secret's name beside the view tabs ([eb1e0c4](https://github.com/pkhsaxena/berglas-ui/commit/eb1e0c4313264ac6a3c8a41825654d30598527ca))


### Bug Fixes

* answer the desktop probe in the browser version ([0e69cca](https://github.com/pkhsaxena/berglas-ui/commit/0e69cca9797c310035be38d8f72a4c22846e1d83))
* **build:** require macOS 13 for the mac app ([0e69cca](https://github.com/pkhsaxena/berglas-ui/commit/0e69cca9797c310035be38d8f72a4c22846e1d83))
* **core:** don't log a request the browser left as a failure ([0e69cca](https://github.com/pkhsaxena/berglas-ui/commit/0e69cca9797c310035be38d8f72a4c22846e1d83))
* **deps:** build with Go 1.27.5 and golang.org/x/net 0.64.0 ([5004795](https://github.com/pkhsaxena/berglas-ui/commit/500479558d101ac6660c2bc1342f28d2b99e09f2))
* **ui:** copy only the .env rows a selection covers, one row included ([70ca371](https://github.com/pkhsaxena/berglas-ui/commit/70ca37141c3914caef2221d809587fc6944ba951))
* **ui:** give the overview's time column a minimum width ([2684e98](https://github.com/pkhsaxena/berglas-ui/commit/2684e987492b1f47ef0cdaa8f4dd4d9eb031ef2a))
* **ui:** highlight only text when selecting in WebKit ([3faee40](https://github.com/pkhsaxena/berglas-ui/commit/3faee400a5b2c2d9cfe8a24a7303d0f7f5459534))
* **ui:** keep the change sign next to its key in the edit review ([6392dae](https://github.com/pkhsaxena/berglas-ui/commit/6392dae00d852e1e26ac21c9f15cae7ed3c25398))
* **ui:** keep the Host header in the dev server's proxy ([0e69cca](https://github.com/pkhsaxena/berglas-ui/commit/0e69cca9797c310035be38d8f72a4c22846e1d83))
* **ui:** let the overview's secret names be selected ([0e69cca](https://github.com/pkhsaxena/berglas-ui/commit/0e69cca9797c310035be38d8f72a4c22846e1d83))
* **ui:** restore a removed key exactly as it was written ([febc6c6](https://github.com/pkhsaxena/berglas-ui/commit/febc6c69e4c754c2e26157cc379ec6657410a6ad))
* **ui:** select exactly one key or value on triple-click ([75d2e90](https://github.com/pkhsaxena/berglas-ui/commit/75d2e90f2c6618a133ebb035ccdec87c007d5c6b))
* **ui:** send ⌘C row copies through the mac app's clipboard ([d1ee487](https://github.com/pkhsaxena/berglas-ui/commit/d1ee48758b9e7550211e92bf81037bd941857b8c))
* **ui:** show docker logs first in the sign-in setup hint ([0e69cca](https://github.com/pkhsaxena/berglas-ui/commit/0e69cca9797c310035be38d8f72a4c22846e1d83))
* **ui:** stop WebKit painting a strip above selected keys and values ([71718e5](https://github.com/pkhsaxena/berglas-ui/commit/71718e5b6ef5e49d45780a0f2dafe56e5b70cad8))
* **ui:** update the secret list after a save ([0e69cca](https://github.com/pkhsaxena/berglas-ui/commit/0e69cca9797c310035be38d8f72a4c22846e1d83))


### Performance

* **ui:** parse the editor draft once per render ([0133363](https://github.com/pkhsaxena/berglas-ui/commit/01333639b54d2d783081dc49bd1807c7c822d5a5))

## [0.2.0](https://github.com/pkhsaxena/berglas-ui/compare/v0.1.1...v0.2.0) (2026-11-30)


### Features

* **install:** one installer for the mac app, the binary and Docker ([9217b76](https://github.com/pkhsaxena/berglas-ui/commit/9217b761397e2f557125c83fdbf38c9a6c82c97f))

## [0.1.1](https://github.com/pkhsaxena/berglas-ui/compare/v0.1.0...v0.1.1) (2026-11-30)


### Bug Fixes

* **ci:** build the release files on a manual Release run ([5ad119f](https://github.com/pkhsaxena/berglas-ui/commit/5ad119f66dad469c8807617747fa625f5478b4bc))
