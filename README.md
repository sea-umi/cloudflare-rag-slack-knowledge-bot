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

Cloudflareへ登録する秘密情報は、ソースコードやwrangler設定へ直書きせず、wrangler secret putを使用します。

ローカルD1の初期化は次のコマンドです。

~~~powershell
npm run db:migrate:local
~~~

## API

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

## データベース

主なテーブルは次のとおりです。

- departments：部署マスタ
- documents：文書の最新版
- document_versions：文書の版とEmbeddingモデル
- document_chunks：検索単位の本文とVectorize ID
- user_departments：Slackユーザーと部署
- ingestion_runs / ingestion_items / ingestion_logs：初回・差分取込の進捗とエラー
- processed_slack_events：Slackイベントの重複処理防止

## 公開時の注意

- APIキー、Slackトークン、Cloudflareトークンをコミットしない
- 実際の機密文書や本番SharePoint情報をコミットしない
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
