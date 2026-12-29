<div align="center">
<img src="docs/icon.png" width="96" alt="">

# 花明かり

**自分のPCの中だけで動く、桜色のAIチャット**

[ダウンロード](https://github.com/yuimaruofbook/hanaakari/releases/latest) ・ [インストール](#インストール) ・ [使い方](#使い方) ・ [困ったとき](#困ったとき) ・ [English](#english)

![ファイルの変更を確認するカード](docs/approval.png)
</div>

花明かりは、AIモデル [Neutrino-2](https://huggingface.co/FermionResearch/Neutrino-2) と自分のPCで会話するためのアプリです。質問に答えるほか、選んだフォルダの中のファイルを読み書きし、Webでの調べものもします。

会話はPCの外に送られません。外部に接続するのは、インストール時のダウンロードと、Web検索を許可したときだけです。

Fermion Research とは無関係の、非公式のアプリです。

## できること

- **ファイルの仕事を任せる**: フォルダを選ぶと、その中のファイルを検索、編集、作成、移動、削除します。変更の前に差分を見せて確認します。「自動モード」なら、確認なしで最後まで進めます。
- **長い文章を読む**: 日本語で約10万文字まで読めます。会話が長くなると、自動で要約して続けます。
- **Webで調べる**: 検索してページを読み、出典のURLを付けて答えます。
- **答えを見直す**: 「ループ」を2以上にすると、答えをもう一度検討し、間違いのある箇所だけを直します。
- **途中から再開する**: 停止しても、「続けて」と送れば続きから進めます。会話は自動で保存されます。
- **よく使う指示を呼び出す**: `Documents/Hanaakari/prompts` フォルダに `.md` や `.txt` ファイルを置いておくと、入力欄で `/` を打って一覧から呼び出せます。

| 桜 | 夜桜 |
|---|---|
| ![開始画面](docs/start.png) | ![ダークモードと文脈の長さの設定](docs/night.png) |

## 軽さ

モデルは必要なときだけ読み込みます。入力を始めると読み込み、次のどれかになると自動で片付けます。

- 3分間使わない
- 最小化して1分たつ
- 他のソフトがGPUメモリを必要とする

| | モデルが休んでいる間 | 会話中 |
|---|---|---|
| GPUメモリ | 0 | 約6.7GB |
| メインメモリ | 約0.1GB | 約2GB（読み込み中は一時的に約7.5GB） |
| CPU | ほぼ0 | 1コアの約4分の1 |

答えは毎秒約70トークンの速さで出ます。モデルの読み込みは約25秒です。いずれも RTX 5060 Ti 16GB を載せた Windows のPCで測りました。

<details>
<summary>文脈の長さと、GPUメモリの使用量</summary>

「文脈」は、AIが一度に扱える文章の長さです。初期設定の「自動」では、会話の長さに合わせて必要な分だけ広げます。広げるときは、モデルを読み込み直します。

| 文脈の長さ | 16K | 32K | 64K | 96K | 131K |
|---|---|---|---|---|---|
| 会話中 | 約6.7GB | 約6.8GB | 約7.1GB | 約7.3GB | 約7.6GB |
| 上限近くの長文を読む間 | 約7.2GB | 約7.5GB | 約8.3GB | 約9.3GB | 約9.5GB |

「自動」は、Webがオンなら32K、フォルダを使うなら64Kから始めます。

</details>

## 動作環境

| OS | 必要なもの | モデルを含めた動作確認 |
|---|---|---|
| Windows 10 / 11 (x64) | NVIDIA GPU（RTX 20シリーズ以降、メモリ8GB以上。長い文章には10GB以上） | Windows 11 と RTX 5060 Ti 16GB で確認 |
| Linux (x86_64) | 同上。画面の表示に WebKitGTK 4.1（2.50以降） | **未確認** |
| macOS 26 以降 | Apple シリコン、メモリ16GB以上 | **未確認** |

ディスクの空きは約10GB必要です。Intel Mac と、NVIDIA以外のGPUには対応していません。Linux と macOS では、モデルを使わない自動テストだけを行っています。

## インストール

### Windows

1. [uv](https://docs.astral.sh/uv/)（必要な部品を集める道具）を入れます。ターミナルで `winget install astral-sh.uv` を実行してください。
2. [最新版](https://github.com/yuimaruofbook/hanaakari/releases/latest)の `hanaakari-windows-x64.zip` をダウンロードして展開し、置いておきたい場所に移します。
3. 中の `install.cmd` をダブルクリックします。
4. デスクトップかスタートメニューの「花明かり」から起動します。

「WindowsによってPCが保護されました」と表示されたら、「詳細情報」から「実行」を選んでください。このアプリには、発行元を証明する有料の署名がありません。

### macOS / Linux

1. [uv](https://docs.astral.sh/uv/)（必要な部品を集める道具）を入れ、ターミナルを開き直します。

   ```sh
   curl -LsSf https://astral.sh/uv/install.sh | sh
   ```
2. Linux では、画面の表示に使う WebKitGTK を入れます（Ubuntu 24.04 の例）。

   ```sh
   sudo apt install libwebkit2gtk-4.1-0 fonts-noto-cjk
   ```
3. 置いておきたい場所に移動して、ダウンロードとインストールを実行します。

   macOS:
   ```sh
   curl -L https://github.com/yuimaruofbook/hanaakari/releases/latest/download/hanaakari-macos-arm64.tar.gz | tar xz
   sh hanaakari/install.sh
   ```
   Linux:
   ```sh
   curl -L https://github.com/yuimaruofbook/hanaakari/releases/latest/download/hanaakari-linux-x64.tar.gz | tar xz
   sh hanaakari/install.sh
   ```
4. 「花明かり」のアイコンから起動します（macOS: ホームの「アプリケーション」フォルダ、Linux: アプリ一覧）。

### 最初の起動、更新、移動

- **最初にメッセージを送るとき**、モデル（約4.8GB）を自動でダウンロードします。
- **更新するとき**は、アプリを閉じ、新しい版を同じフォルダに上書きして、インストーラーをもう一度実行します。会話（`Documents/Hanaakari/history`）、プロンプト（`Documents/Hanaakari/prompts`）、設定、モデルはそのまま残ります。`AGENTS.md` を編集しているときは、上書きされるので、先に控えを取ってください。
- **フォルダを移動したとき**も、インストーラーをもう一度実行してください。

## 使い方

| 場所 | 役割 |
|---|---|
| **＋** | テキストファイル（2MBまで）を添付します。ドラッグ＆ドロップもできます。 |
| **フォルダを選ぶ** | AIが作業するフォルダを決めます。その外のファイルには触れません。 |
| **確認しながら / 自動モード** | ファイルを変える前にたずねるかどうかを選びます。フォルダを選ぶと表示されます。 |
| **Web** | 検索とページの閲覧を許可します。 |
| **思考** | 考える深さです。早く答えてほしいときは「低」や「なし」にします。 |
| **文脈** | 一度に扱える文章の長さです。GPUメモリをすぐ空けるボタンもここにあります。 |
| 右端の**詳しい設定** | 答えを見直す回数（ループ）と、答えのゆらぎ（温度）です。 |
| 答えの下の**聴診器** | 直前の答えを `AGENTS.md` の指示に照らして採点し、指示の直し方を提案します。 |
| 左下の**プラグ** | 他のアプリからつなぐためのアドレスを表示します（OpenAI互換のAPI）。 |

AIへの指示は [`AGENTS.md`](AGENTS.md) に書いてあります。編集すると、次のメッセージから反映されます。

### よく使う指示の再利用（スラッシュコマンド）

`Documents/Hanaakari/prompts` フォルダに `.md` または `.txt` ファイル（例: `summarize.md`、`translate.md`）を保存すると、チャット入力欄で `/` を入力したときに候補が表示されます。

- 矢印キー（↑ / ↓）と `Tab` / `Enter` キー、またはクリックで入力欄に挿入できます。
- ファイル内に `{{言語}}` のようなプレースホルダーを書いておくと、挿入時に最初の `{{...}}` が自動で選択され、そのまま上書きして入力できます。

## 困ったとき

| 症状 | 対処 |
|---|---|
| 「モデルを読み込めませんでした」と出る | GPUを使っている他のソフトを終了して、もう一度送信します。 |
| 答えが途中で止まった | 「続けて」と送ります。 |
| ファイルを元に戻したい | `backup` フォルダに、変更前のファイルが日時付きで残っています。 |
| 答えが遅い | 「思考」を「低」に、「文脈」を「自動」にします。 |
| PDF・Word・画像を読ませたい | 対応していません。テキストに変換して添付してください。 |
| Linux で画面が開かない | 上の WebKitGTK を入れます。 |

解決しないときは、[Issues](https://github.com/yuimaruofbook/hanaakari/issues) に、OSとGPUの種類を書いて知らせてください。モデルの読み込みの記録は `studio/app-server.log` にあります。

## 安全とプライバシー

- 会話は `Documents/Hanaakari/history` フォルダに、暗号化せずに保存します。`backup` フォルダの控えは、自動では消えません。
- Web検索をオンにすると、検索語が Yahoo!検索 に送られます。会話の内容が検索語に含まれることもあるので、機密の話題ではオフにしてください。
- ファイルを読んだ会話では、AIが初めてのURLを開く前に確認します（自動モードでは開きません）。Webページに仕込まれた指示で、内容が外に送られるのを防ぐためです。
- AIは、プログラムやコマンドを実行できません。
- モデルが動いている間、`http://127.0.0.1:8000` のAPIには認証がありません。このPCのブラウザで開いたページからも呼び出せます。ファイル操作はこのAPIからはできません。
- 小型のモデルなので、もっともらしい間違いをします。大事な内容は確かめてください。

## 仕組みと開発

| ファイル | 内容 |
|---|---|
| `src/` | ウィンドウと、ファイル、Web、履歴の処理（Rust） |
| `web/` | 画面のソース。[Astryx](https://github.com/meta/astryx) の部品で組み立て、`page/` に書き出します |
| `engine.py` / `gpu.py` | モデルのエンジン。必要なときだけ起動し、GPUメモリとCPUの負担を抑えます |
| `install.py` | インストーラー |

Python を使うのはエンジンだけです。Python 用にしか配布されていないためです。

ソースコードから使うときは、[Rust](https://rustup.rs/) を入れてからインストーラーを実行します。プログラムはその場でビルドされます。Linux では `libwebkit2gtk-4.1-dev` も必要です。

テストは `cargo test` で実行します。実際のウィンドウも動かします。モデルは不要です。画面を直したときは、`web` フォルダで `npm ci --ignore-scripts` と `node build.mjs` を実行してください。

「ループ」は、NVIDIA の [Dory2.0](https://research.nvidia.com/labs/nemotron/dory2.0/) の「ループ条件付け」と「適応デルタ更新」の考え方を、モデルの内部ではなく答えの文章に当てはめたものです。同じ効果があるわけではありません。正解の決まった13問では、思考「なし」の正解が7問から11問に増え、思考「低」では増えませんでした。

## ライセンス

このリポジトリのコードは [MIT License](LICENSE) です。プログラムに含まれるライブラリのライセンスは [licenses/libraries.txt](licenses/libraries.txt) にあります。

次のものは同梱せず、インストール時や初回起動時に配布元から取得します。それぞれのライセンスに従ってください。

- **Neutrino-2 と推論エンジン**: Powered by Neutrino, Fermion Research. [Fermion Community License 1.1](https://huggingface.co/FermionResearch/Neutrino-2/blob/main/LICENSE.md)。個人の非商用利用、研究、教育は無料です。組織での商用利用には、規模に応じて登録か商用契約が必要です。
- **[obscura](https://github.com/h4ckf0r0day/obscura)**: Webの閲覧に使うブラウザ（Apache License 2.0）
- **[lean-ctx](https://github.com/yvgude/lean-ctx)**: 長いファイルの目次を作るプログラム（Apache License 2.0）。利用状況を送信する機能は切ってあります。

次のプロジェクトの文章を取り込んでいます（いずれも MIT License、[全文](licenses)）。

- [ponytail](https://github.com/dietrichgebert/ponytail)、[pstack](https://github.com/cursor/plugins/tree/main/pstack): `AGENTS.md` の指示
- [hermes-agent-self-evolution](https://github.com/NousResearch/hermes-agent-self-evolution): 「診断」の採点基準

## English

Hanaakari (花明かり, "the glow of cherry blossoms at night") is an unofficial desktop chat app for [Neutrino-2](https://huggingface.co/FermionResearch/Neutrino-2), a 26.4B reasoning model compressed to 4.8 GB. Everything runs on your own computer. The interface is in Japanese only.

- Pick a folder and let the model read and edit its files. Every change is shown as a diff and needs your approval, unless you switch to automatic mode.
- Context of up to 131K tokens, optional web search, and a review loop that corrects only the wrong parts of an answer.
- Reusable prompts: save `.md` or `.txt` files in `Documents/Hanaakari/prompts` and type `/` in the chat box to insert them (with automatic selection of `{{placeholder}}` variables).
- Light: the window takes about 0.1 GB of memory and no GPU. A chat takes about 6.7 GB of GPU memory and a quarter of one processor core, at about 70 tokens per second (RTX 5060 Ti). The model loads when you start typing, and frees the GPU after three idle minutes, one minute after you minimize the window, or when another program needs it.

**Requirements:** Windows 10/11 or Linux (x86_64, WebKitGTK 4.1 from version 2.50) with an NVIDIA GPU (RTX 20 or newer, 8 GB or more, 10 GB for the longest texts), or a Mac with Apple silicon, macOS 26 or later and 16 GB of memory. With the model it has been run on Windows only; on Linux and macOS only the automatic tests run.

**Install:** get [uv](https://docs.astral.sh/uv/getting-started/installation/), download the [latest release](https://github.com/yuimaruofbook/hanaakari/releases/latest) for your system, then run `install.cmd` (Windows) or `sh install.sh` (macOS, Linux). To build from source you also need [Rust](https://rustup.rs/).

The code is MIT licensed. The model is downloaded separately under the Fermion Community License 1.1.
