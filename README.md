# 案件7：RAGナレッジ検索 + Slack連携

コンサルティング会社の過去文書を、Slackから自然文で検索するシステムです。

## このプロジェクトで確認すること

- PDF・Word文書をセクション単位に分割する
- Gemini Embeddingで文書と質問をベクトル化する
- Cloudflare Vectorizeで意味検索する
- Cloudflare D1で本文・部署・取込状態を管理する
- 部署外の文書を検索結果へ混ぜない
- Slackの3秒制限を守り、受付と重い検索処理を分離する
- 検索結果にファイル名・セクション・ページを付ける

## 構成

~~~text
ローカルPDF / Word
  ↓
TypeScript + Node.jsの取込CLI
  ↓
Gemini Embedding
  ↓
Cloudflare Vectorize（ベクトル）
Cloudflare D1（本文・メタデータ・状態）
  ↑
Cloudflare Workers
  ↑
Slack Bot
~~~

課題ではSharePointの代わりに、リポジトリ内のサンプル文書を使用します。本番のSharePoint連携はPhase 2として設計に残しています。

## セットアップ

Node.jsを用意したあと、プロジェクトフォルダで実行します。

~~~powershell
npm install
Copy-Item .env.example .env
npm run typecheck
npm test
~~~

APIキーを設定するまでは、Gemini・Cloudflare・Slackへ接続する処理は実行できません。キーは.envに保存し、GitHubへ登録しません。

## 文書取込のdry-run

最初は外部APIへ送信しないdry-runを実行します。

~~~powershell
npm run ingest:dry-run
~~~

この処理はPDFとWordを読み込み、ページ・セクション・チャンクの確認用manifestをtmp/へ出力します。Gemini、D1、Vectorizeへの登録は行いません。

## Embedding生成と本登録

キーとCloudflare WorkerのURLを設定したあと、100文書単位・同時5リクエストを基本にEmbedding生成と登録を行います。

~~~powershell
$env:IMPORT_ENDPOINT = "https://your-worker.example.workers.dev/admin/import"
npm run ingest:import
~~~

この処理では、429や一時的なサーバーエラーに対して最大3回まで待って再試行します。失敗した場合は、どの文書のEmbedding処理で止まったかをターミナルで確認できます。

Vectorizeの登録に失敗した場合は、D1のチャンクをindexedに確定しません。D1とVectorizeの状態がずれたまま検索対象になることを防ぐためです。

## 環境変数

設定例は.env.exampleにあります。

- GEMINI_API_KEY：Google AI StudioのAPIキー
- GEMINI_EMBEDDING_MODEL：Embeddingモデル名
- GEMINI_GENERATION_MODEL：回答生成モデル名
- SLACK_SIGNING_SECRET：Slack署名検証用
- SLACK_BOT_TOKEN：Slack投稿用
- SLACK_THREAD_CONTEXT_ENABLED：スレッド会話モード。MVPでは `false`、Phase 2で検証後に `true`
- SLACK_PROGRESS_ENABLED：Slackへ「検索中です」を表示する設定

Cloudflareへ登録する秘密情報は、ソースコードやwrangler設定へ直書きせず、wrangler secret putを使用します。

ローカルD1の初期化は次のコマンドです。

~~~powershell
npm run db:migrate:local
~~~

## API

### ローカル検索画面

Slackを使わずに検索結果と上位5件の出典を確認するための、ローカル専用画面を用意しています。

~~~powershell
npm run search:ui
~~~

ブラウザで `http://127.0.0.1:8787` を開き、検証ユーザーと質問を選択します。この画面はローカルからWorkerの検索APIへ中継するだけで、SlackトークンやGemini APIキーをブラウザへ公開しません。検索回答と、文書名・セクション・ページ・類似度スコア付きのTop 5を確認できます。

### ヘルスチェック

GET /health

### 検索

POST /api/search

リクエスト例：

~~~json
{
  "question": "ROI試算を含む提案はどれですか？",
  "slackUserId": "U_EXAMPLE"
}
~~~

利用者の部署はリクエスト本文から信用せず、D1のuser_departmentsから取得します。未登録ユーザーは検索できません。

### Slack

POST /slack/events

Slackの署名を検証したあと、3秒以内に受付を返します。検索とGeminiの回答生成はctx.waitUntilで後続処理します。大量運用ではCloudflare Queuesへ置き換える方針です。

MVPでは、Slackのスレッドへ返信しますが、検索には今回の質問だけを使います。スレッドの過去履歴はD1へ保存しません。これにより、古い回答が新しい検索へ影響すること、機密情報を不要に保持することを避けます。スレッド内で「先ほどの件」などを参照したい場合は、質問対象を具体的に書き直してください。会話履歴の参照はPhase 2以降で追加します。

### 実際のSlack利用フロー

推奨運用は、部署ごとの専用プライベートチャンネルと、D1のユーザー部署制御を併用する方法です。

1. 管理者が `#knowledge-strategy`、`#knowledge-it` などの専用チャンネルを作成する
2. 各部署のメンバーと `7 Knowledge Bot` を該当チャンネルへ参加させる（チャンネル上部の「メンバーを招待する」から追加）
3. 利用者がチャンネルで `@7 Knowledge Bot` を付けて質問する
4. Botが質問をスレッドへ受け付け、利用者の部署に許可された文書だけを検索する
5. 追加質問も同じスレッドで送れますが、MVPでは過去履歴を使わないため、質問内容を具体的に書きます

本番の標準権限はD1の `user_departments` で判定します。チャンネルのメンバー全員に回答が見えるため、機密性が高い質問はBotとのDMを使います。

今回のように、1人で全部門の動作確認をする場合だけ、`channel_department_overrides` を使います。この設定は「チャンネルID + 指定SlackユーザーID」の組み合わせに限定されるため、チャンネルにいる他の利用者の権限は変更しません。課題検証用の設定であり、本番では管理者承認と期限管理を付けて運用します。

## データベース

主なテーブルは次のとおりです。

- departments：部署マスタ
- documents：文書の最新版
- document_versions：文書の版とEmbeddingモデル
- document_chunks：検索単位の本文とVectorize ID
- user_departments：Slackユーザーと部署
- ingestion_runs / ingestion_items / ingestion_logs：初回・差分取込の進捗とエラー
- processed_slack_events：Slackイベントの重複処理防止
- slack_thread_contexts：Phase 2以降で使う利用者ごとのスレッド文脈（最大8メッセージ・10日保持）
- channel_department_overrides：動作確認時に、指定したSlackユーザーだけへチャンネル別の検索部署を設定する

### Phase 2の会話参照設計

ChatGPTのような会話は、無制限に全履歴を送るのではなく、次の構成にする。

1. Slackの `channel_id + thread_ts + user_id` で会話を識別する
2. D1には直近4〜8メッセージと短い要約だけを保存する
3. 「それ」「先ほどの件」の質問を、Geminiで単独でも意味が通る検索質問へ書き換える
4. 文書検索は書き換え後の質問で行い、会話履歴を文書検索対象には混ぜない
5. 回答生成時だけ、要約・直近メッセージ・今回の検索結果をGeminiへ渡す
6. 10日間のTTL、マスキング、利用者・部門・チャンネルの一致確認を行う

これにより、会話の自然さを高めながら、全履歴送信によるコスト増加・古い情報の混入・機密情報の過剰保存を抑えられる。

## 公開時の注意

- APIキー、Slackトークン、Cloudflareトークンをコミットしない
- 実際の機密文書や本番SharePoint情報をコミットしない
- マスキングだけで機密情報保護が完了すると扱わない
- 本番ではGemini APIへの送信可否とデータ保持条件を契約・設定で確認する
- サンプルPDFを公開する場合は、架空データであることを確認する
- 無料枠の検証結果を、そのまま5,000件本番の保証値と扱わない

## 評価

検索評価はcase7-test-questions.csvの12問を使用します。

- 1〜8問：正解文書がTop5に含まれるか
- 9問：複数の正解文書がTop5に含まれるか
- 10〜11問：該当なし回答ができるか
- 12問：人事部ユーザーへIT部文書を返さないか

Recall@5はチャンク数ではなく文書単位で計算します。同じ文書のチャンクが複数入っても1文書として数えます。

検索結果をtmp/search-results.jsonへ次の形式で保存すると、評価レポートを作成できます。

~~~json
{
  "1": ["case7-doc1-strategy-dx-bank.pdf"],
  "9": [
    "case7-doc1-strategy-dx-bank.pdf",
    "case7-doc3-it-cloud-migration.pdf",
    "case7-doc4-sales-proposal-retail.pdf"
  ],
  "10": [],
  "11": [],
  "12": []
}
~~~

~~~powershell
npm run evaluate
~~~

Cloudflare上のWorkerへ12問を送信して実測結果を作る場合は、次を実行します。Q9は部署別デモユーザーの結果を評価用に統合します。

~~~powershell
npm run evaluate:live
npm run evaluate -- tmp/live-search-results.json
~~~
