<div align="center">
<img src="docs/icon.png" width="96" alt="">

# 花明かり

**自分のPCの中だけで動く、桜色のAIチャット**

[ダウンロード](https://github.com/yuimaruofbook/hanaakari/releases/latest) ・ [インストール](#インストール) ・ [使い方](#使い方) ・ [English](#english)

![変更を確認するカード](docs/approval.png)
</div>

[Neutrino-2](https://huggingface.co/FermionResearch/Neutrino-2)（26.4Bパラメータ、約4.8GBに圧縮された推論モデル）を、1つのウィンドウで使えるようにしたアプリです。会話はPCの外に送られません。外部に接続するのは、インストール時のダウンロードと、Web検索を許可したときだけです。

Fermion Research とは無関係の、非公式のアプリです。

## できること

- **フォルダを選んで仕事を任せる**: 選んだフォルダの中のファイルを、AIが検索、読み取り、編集、作成、移動、削除します。変更の前には必ず差分を見せて確認し、元のファイルの控えも残します。
- **長い文章を読む**: 最大131Kトークン（日本語で約10万文字）まで。長さはスライダーで変えられます。
- **Webで調べる**: 検索してページを読み、出典のURLを付けて答えます。いつでもオフにできます。
- **回答を見直す**: 「ループ」を2以上にすると、回答をもう一度検討し、間違いのある箇所だけを直します。
- **GPUメモリをできるだけ使わない**: 会話中で約6.7GB。何度会話しても増えません。3分使わないか、最小化して1分たつか、他のソフトがGPUを必要とすると自動で解放します。ボタンですぐに空けることもできます。
- **他のアプリから使う**: OpenAI互換のAPIとしても使えます（モデルの読み込み中のみ）。

| 桜 | 夜桜 |
|---|---|
| ![開始画面](docs/start.png) | ![ダークモードと文脈の長さの設定](docs/night.png) |

## 動作環境

| OS | 必要なもの | 確認の状況 |
|---|---|---|
| Windows 10 / 11 (x64) | NVIDIA GPU（RTX 20シリーズ以降、メモリ8GB以上。長い文章には10GB以上） | RTX 5060 Ti 16GB で、モデルを含む全機能を確認 |
| Linux (x86_64) | 同上 | インストール、画面、ファイル操作を自動テストで確認。**モデルを動かした確認はまだ** |
| macOS 26 以降 | Apple シリコン、メモリ16GB以上 | 同上。仮想マシンではモデルを読み込めませんでした。**実機は未確認** |

ディスクの空きは約10GB必要です。Intel Mac と、NVIDIA以外のGPUには対応していません。

GPUメモリの使用量（RTX 5060 Ti での実測）:

| 文脈の長さ | 16K | 32K | 64K | 96K | 131K |
|---|---|---|---|---|---|
| 会話中 | 約6.7GB | 約6.8GB | 約7.1GB | 約7.3GB | 約7.6GB |
| 上限近くの長文を読む間 | 約7.2GB | 約7.5GB | 約8.3GB | 約9.3GB | 約9.5GB |

メインメモリの使用量は、モデルの読み込み中に一時的に約7.5GB、会話中は約2GBです。

初期設定の「自動」では、会話の長さに合わせて必要な分だけ広げます（Webがオンなら32K、フォルダを使うなら64Kから）。広げるときは、モデルの読み込み直しに約30秒かかります。

## インストール

1. [uv](https://docs.astral.sh/uv/getting-started/installation/) を入れます。
   - Windows: `winget install astral-sh.uv`
   - macOS / Linux: `curl -LsSf https://astral.sh/uv/install.sh | sh`
2. [最新版のソースコード](https://github.com/yuimaruofbook/hanaakari/releases/latest)をダウンロードして展開し、置いておきたい場所に移します。
3. インストーラーを実行します。
   - Windows: `install.cmd` をダブルクリック
   - macOS / Linux: ターミナルで `sh install.sh`
4. 「花明かり」のアイコンから起動します（Windows: デスクトップとスタートメニュー、macOS: ホームの「アプリケーション」フォルダ、Linux: アプリ一覧）。

Windows では、アイコンを右クリックして「タスクバーにピン留めする」を選ぶと、次から1クリックで起動できます。起動中にもう一度押すと、開いているウィンドウが前面に出ます。

最初にメッセージを送るとき、モデル（約4.8GB）を自動でダウンロードします。フォルダを移動したときは、インストーラーをもう一度実行してください。

Linux で画面が開かないときは、Qt に必要なライブラリを入れてください。Ubuntu 24.04 では次のとおりです。

```sh
sudo apt install libegl1 libnss3 libasound2t64 libxkbcommon-x11-0 libxkbfile1 libxcb-cursor0 libxcb-icccm4 libxcb-image0 libxcb-keysyms1 libxcb-randr0 libxcb-render-util0 libxcb-shape0 libxcb-xinerama0 libxcb-xkb1 libxcomposite1 libxdamage1 libxrandr2 libxtst6 fonts-noto-cjk
```

## 使い方

| 場所 | 役割 |
|---|---|
| **＋ファイル** | テキストファイル（2MBまで）を添付します。ドラッグ＆ドロップもできます。PDF・Word・画像は読めません。 |
| **フォルダを選ぶ** | AIが作業するフォルダを決めます。その外のファイルには触れません。 |
| **文脈** | 一度に扱える文章の長さを変えます。 |
| **思考** | 考える深さ。早く答えてほしいときは「低」や「なし」に。 |
| **ループ** | 回答を見直す回数。思考「なし」のときに2回にすると効果があります。 |
| **Web** | 検索とページの閲覧を許可します。 |
| **診断** | 直前の回答を `AGENTS.md` の指示に照らして採点し、指示の直し方を提案します。 |

AIへの指示は [`AGENTS.md`](AGENTS.md) に書いてあります。編集すると次のメッセージから反映されます。

## 安全とプライバシー

- 会話は `history` フォルダに、暗号化せずに保存します。変更前のファイルの控えは `backup` フォルダに残り、自動では消えません。
- Web検索をオンにすると、検索語が Yahoo!検索 に送られます。会話の内容が検索語に含まれることもあるので、機密の話題ではオフにしてください。
- ファイルを読んだ会話では、AIが初めてのURLを開く前に確認します。Webページに仕込まれた指示で、内容が外に送られるのを防ぐためです。
- プログラムやコマンドは実行できません。
- モデルが動いている間、`http://127.0.0.1:8000` のAPIには認証がなく、このPCのブラウザで開いたページからも呼び出せます。ファイル操作はこのAPIからはできません。
- 小型のモデルなので、もっともらしい間違いをします。大事な内容は確かめてください。

## 仕組み

| ファイル | 内容 |
|---|---|
| `app.py` | ウィンドウ、会話の保存、モデルの起動と停止 |
| `desktop.py` | OSごとに違う処理 |
| `gpu.py` | エンジンのGPUメモリの使用量を、必要な分だけに抑えます |
| `app.js` / `ui.py` / `theme.css` | 画面。`fermion-research` に付属の画面を、起動時に作り替えます |
| `files.py` / `browser.py` | AIが使う、ファイルとWebの道具 |
| `loops.py` | 回答の見直し |

「ループ」は、NVIDIA の [Dory2.0](https://research.nvidia.com/labs/nemotron/dory2.0/) の「ループ条件付け」と「適応デルタ更新」の考え方を、モデルの内部ではなく回答の文章に当てはめたものです。同じ効果があるわけではありません。正解の決まった13問では、思考「なし」の正解が7問から11問に増え、思考「低」では増えませんでした。

テストは、インストール後に次の2つを実行します（Windows では `.venv/Scripts/python`）。モデルは不要です。

```sh
.venv/bin/python test_app.py
.venv/bin/python test_window.py
```

## ライセンス

このリポジトリのコードは [MIT License](LICENSE) です。次のものは同梱せず、インストール時や初回起動時に配布元から取得します。それぞれのライセンスに従ってください。

- **Neutrino-2 と推論エンジン**: Powered by Neutrino, Fermion Research. [Fermion Community License 1.1](https://huggingface.co/FermionResearch/Neutrino-2/blob/main/LICENSE.md)。個人の非商用利用、研究、教育は無料です。組織での商用利用には、規模に応じて登録か商用契約が必要です。
- **[obscura](https://github.com/h4ckf0r0day/obscura)**: Webの閲覧に使うブラウザ（Apache License 2.0）

次のプロジェクトの文章を取り込んでいます（いずれも MIT License、[全文](licenses)）。

- [ponytail](https://github.com/dietrichgebert/ponytail)、[pstack](https://github.com/cursor/plugins/tree/main/pstack): `AGENTS.md` の指示
- [hermes-agent-self-evolution](https://github.com/NousResearch/hermes-agent-self-evolution): 「診断」の採点基準

## English

Hanaakari (花明かり, "the glow of cherry blossoms at night") is an unofficial desktop chat app for [Neutrino-2](https://huggingface.co/FermionResearch/Neutrino-2), a 26.4B reasoning model compressed to 4.8 GB. Everything runs on your own computer. The interface is in Japanese only.

- Pick a folder and let the model read and edit its files. Every change is shown as a diff and needs your approval.
- Context of up to 131K tokens, optional web search, and a review loop that corrects only the wrong parts of an answer.
- Uses about 6.7 GB of GPU memory during a chat. The model loads when you start typing, and frees the GPU after three idle minutes, one minute after you minimize the window, or when another program needs it.

**Requirements:** Windows 10/11 or Linux (x86_64) with an NVIDIA GPU (RTX 20 or newer, 8 GB or more, 10 GB for the longest texts), or a Mac with Apple silicon, macOS 26 or later and 16 GB of memory. The model has been run on Windows only. On Linux and macOS, automated tests cover the window and the file tools, but not the model.

**Install:** get [uv](https://docs.astral.sh/uv/getting-started/installation/), download the [latest source](https://github.com/yuimaruofbook/hanaakari/releases/latest), then run `install.cmd` (Windows) or `sh install.sh` (macOS, Linux).

The code is MIT licensed. The model is downloaded separately under the Fermion Community License 1.1.
