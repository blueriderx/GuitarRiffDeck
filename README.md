# ScoreDeck

[한국어](#한국어) · [English](#english)

## 한국어

Guitar Pro와 MusicXML 악보를 열어 보고, 들으면서 연습하는 앱(macOS, Windows, Android). 광고와 계정이 없습니다.

### 다운로드

[최신 버전 받기](https://github.com/blueriderx/ScoreDeck/releases/latest)

| 플랫폼 | 파일 | 처음 실행할 때 |
|---|---|---|
| macOS (Apple Silicon) | `.dmg` | 막히면 시스템 설정 → 개인정보 보호 및 보안 → **그래도 열기** |
| Windows (x64) | `-setup.exe` | SmartScreen 경고가 나오면 **추가 정보** → **실행** |
| Android 7.0 이상 | `.apk` | 이 출처의 앱 설치를 허용 |
| iOS 15 이상 (시험판) | `-ios-unsigned.ipa` | 서명이 없어 바로 설치되지 않습니다. AltStore, Sideloadly 같은 도구로 직접 서명해 설치 |

Apple 공증이나 Windows 코드 서명을 받지 않은 앱이라 이런 경고가 나옵니다.

iOS 파일은 시뮬레이터에서만 확인했고 실제 기기에서는 실행해 보지 못한 시험판이며, 유튜브 연동과 인쇄는 아직 되지 않습니다.

PC에서 아이폰으로 악보를 옮기려면 케이블로 연결하고 Finder(맥)나 Apple 기기 앱·iTunes(Windows)의 파일 공유에서 ScoreDeck에 넣으세요. 앱 시작 화면의 「PC에서 넣은 악보」에 나타납니다(폴더째 넣은 것은 나타나지 않음). iCloud Drive 등 파일 앱에 있는 악보는 「파일 열기」나 공유 메뉴의 ScoreDeck으로 엽니다.

### 기능

- **악보**: `.gp3` `.gp4` `.gp5` `.gpx` `.gp` `.musicxml` 파일. 트랙별 보기와 볼륨, 여러 악보를 탭으로 열기, 인쇄(데스크탑)
- **글자 깨짐 방지**: 오래된 GP3~5 파일의 문자 인코딩 자동 감지
- **음원과 같이 연습**: 유튜브, 인터넷 주소, 내 파일의 영상과 음원을 악보에 맞춰 재생. 프리셋으로 저장
- **메트로놈**: 박자, 강세, 세분, 탭 템포. 악보와 함께 쓰기
- **튜너**: 크로매틱과 여러 튜닝, 기준음, A4 430~450Hz
- **사운드 폰트**: `.sf2` `.sf3` 파일 사용
- **8개 언어**: 한국어, 영어, 스페인어, 일본어, 중국어(간체, 번체), 독일어, 프랑스어

### 단축키

| 키 | 동작 |
|---|---|
| `Space` | 재생 / 일시정지 |
| `↑` `↓` | 악보를 한 화면씩 넘기기 |
| `Ctrl+PageUp` / `Ctrl+PageDown` | 이전 / 다음 탭 |
| `⌘/Ctrl+O` | 열기 |
| `⌘/Ctrl+P` | 인쇄 |
| `⌘/Ctrl+,` | 설정 |

### 빌드

필요한 것: Node.js, Rust, [Tauri 2 준비물](https://v2.tauri.app/start/prerequisites/). Android는 Android SDK와 NDK도 필요합니다.

```sh
cd app
npm install
npx tauri dev              # 개발 실행
npx tauri build            # 설치 파일
npx tauri android build    # Android
```

### 테스트

```sh
cd app
for f in scripts/*.test.mjs; do node "$f"; done
```

### 개인정보

개발자는 정보를 수집하지 않습니다. 자세한 내용은 앱의 설정 → 정보 → 개인정보처리방침에 있습니다.

### 후원

| 카카오페이 | 토스 |
| --- | --- |
| <img src="app/public/kakao.jpg" width="180" alt="카카오페이 후원 QR 코드"> | <img src="app/public/toss.jpg" width="180" alt="토스 후원 QR 코드"> |

휴대폰에서는 [카카오페이 링크](https://qr.kakaopay.com/2810060111426499510029069c402730)를 누르세요.

### 라이선스

[MPL-2.0](LICENSE). 악보 표시와 재생에 [alphaTab](https://github.com/CoderLine/alphaTab)(MPL-2.0)을 씁니다. 함께 들어 있는 Bravura 글꼴(SIL OFL 1.1)과 Sonivox 사운드 폰트(Apache-2.0)는 각자의 라이선스를 따릅니다.

Guitar Pro는 Arobas Music의 상표이며, 이 앱은 Arobas Music과 관계가 없습니다.

## English

An app for viewing Guitar Pro and MusicXML scores and practising along with them (macOS, Windows, Android). No ads, no account.

### Download

[Get the latest version](https://github.com/blueriderx/ScoreDeck/releases/latest)

| Platform | File | On first launch |
|---|---|---|
| macOS (Apple Silicon) | `.dmg` | If blocked: System Settings → Privacy & Security → **Open Anyway** |
| Windows (x64) | `-setup.exe` | If SmartScreen warns you: **More info** → **Run anyway** |
| Android 7.0 or later | `.apk` | Allow installing apps from this source |
| iOS 15 or later (experimental) | `-ios-unsigned.ipa` | Unsigned, so it cannot be installed directly. Sign and install it yourself with a tool such as AltStore or Sideloadly |

These warnings appear because the app is not notarized by Apple or code-signed for Windows.

The iOS file is an experimental build that has been checked only in the simulator, not on a real device, and YouTube sync and printing do not work in it.

To move scores from a computer to an iPhone, connect it with a cable and add them to ScoreDeck under file sharing in Finder (Mac) or in the Apple Devices app or iTunes (Windows). They appear under “Added from your computer” on the start screen (files inside folders do not). Scores in the Files app, such as in iCloud Drive, open with “Open file” or with ScoreDeck in the share menu.

### Features

- **Scores**: `.gp3` `.gp4` `.gp5` `.gpx` `.gp` `.musicxml` files. Per-track view and volume, several scores in tabs, printing (desktop)
- **Readable text**: detects the character encoding of older GP3–5 files
- **Practise with recordings**: play video and audio from YouTube, a web address or your own files in time with the score, and save it as a preset
- **Metronome**: time signature, accents, subdivisions, tap tempo, or in step with the score
- **Tuner**: chromatic and several tunings, reference tones, A4 430–450 Hz
- **Sound fonts**: use `.sf2` and `.sf3` files
- **8 languages**: Korean, English, Spanish, Japanese, Chinese (Simplified, Traditional), German, French

### Shortcuts

| Key | Action |
|---|---|
| `Space` | Play / pause |
| `↑` `↓` | Turn the score one screen |
| `Ctrl+PageUp` / `Ctrl+PageDown` | Previous / next tab |
| `⌘/Ctrl+O` | Open |
| `⌘/Ctrl+P` | Print |
| `⌘/Ctrl+,` | Settings |

### Build

You need Node.js, Rust and the [Tauri 2 prerequisites](https://v2.tauri.app/start/prerequisites/). Android also needs the Android SDK and NDK.

```sh
cd app
npm install
npx tauri dev              # run in development
npx tauri build            # installers
npx tauri android build    # Android
```

### Tests

```sh
cd app
for f in scripts/*.test.mjs; do node "$f"; done
```

### Privacy

The developer collects no data. Details are in the app under Settings → About → Privacy Policy.

### Support

[Buy me a coffee](https://buymeacoffee.com/blueriderxm)

### License

[MPL-2.0](LICENSE). Scores are rendered and played with [alphaTab](https://github.com/CoderLine/alphaTab) (MPL-2.0). The bundled Bravura font (SIL OFL 1.1) and Sonivox sound font (Apache-2.0) keep their own licenses.

Guitar Pro is a trademark of Arobas Music. This app is not affiliated with Arobas Music.
