# 5,000件の社内文書をSlackから検索するRAGシステムを作った

## はじめに

案件7では、コンサルティング会社が保有する約5,000件の提案書・報告書を、Slackから自然文で検索できるシステムを設計・開発した。

今回の課題では、実際のSharePointや機密文書は使用せず、提供された4件のサンプルPDFを使って検証した。

## 案件の目的と課題の目的

### 案件の目的

- 文書検索にかかる時間を短縮する
- Slackから過去の提案書・報告書を検索できるようにする
- 回答の出典を確認できるようにする
- 部署外の文書を表示しない
- 月50〜100件の追加文書を継続的に検索対象へ追加する

### 今回の課題の目的

- 大規模RAGの要件整理を行う
- セクション単位のチャンキングを実装する
- D1とVectorizeを使ったRAGを構築する
- Slackの非同期処理を実装する
- Recall@5と部署権限を検証する

## ヒアリングで確定した条件

- PDF 3,000件
- Word 1,500件
- PowerPoint 500件
- 合計5,000件
- 月50〜100件の新規追加
- 部署は戦略、業務、IT、人事、営業、管理
- 部署単位のアクセス制御をMVPに含める
- 役職別権限はPhase 2
- 課題では12問の検索テストを使用
- 課題ではローカルフォルダをSharePointの代わりに使用

## MVPで作ったもの

1. PDF・Wordの読み込み経路
2. 見出しを基準にしたセクション単位のチャンキング
3. Gemini Embeddingによるベクトル化
4. Cloudflare Vectorizeによる意味検索
5. Cloudflare D1による本文・部署・取込状態の管理
6. 部署フィルターとD1側の二重確認
7. Slackメンション・DMの受付処理
8. Slackの3秒制限を考慮した非同期処理
9. Recall@5、該当なし、部署権限の評価

## 技術構成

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

開発言語はTypeScriptに統一した。

Cloudflare Workers、D1、Vectorize、Slack連携を同じ言語で扱えるため、PythonとTypeScriptを混在させずに済む。PDF・Wordの解析はNode.jsのローカルCLI、Slack受付と検索はCloudflare Workersに分けた。

## D1とVectorizeの役割分担

### D1に保存する情報

- 文書名
- 部署
- 顧客名
- 作成年
- 機密度
- チャンク本文
- ページ番号
- 取込状態
- ユーザーと部署の対応
- エラーや再実行の履歴

### Vectorizeに保存する情報

- Embeddingベクトル
- チャンクID
- 文書ID
- 部署ID
- セクション名
- ページ情報
- 公開状態

検索時はVectorizeで意味の近いチャンクを探し、戻ってきたチャンクIDを使ってD1から本文と出典を取得する。

## 初回取込パイプライン

5,000件を1回のリクエストで処理するのではなく、文書単位のバッチに分ける。

~~~text
ファイル一覧取得
  ↓
SHA-256で差分確認
  ↓
PDF・Word解析
  ↓
セクション単位に分割
  ↓
D1へpending保存
  ↓
Gemini Embedding
  ↓
Vectorizeへ登録
  ↓
D1をindexedへ更新
  ↓
版をcompletedへ更新
~~~

今回の実装では、100文書単位、Embedding APIへの同時リクエスト5件を基本とした。

また、429や一時的なサーバーエラーに対して最大3回まで再試行する。D1とVectorizeは同じトランザクションではないため、pending、indexed、failedの状態を持たせた。

## 部署権限

Slackユーザーから部署を推測せず、D1のuser_departmentsを参照する。

~~~text
SlackユーザーID
  ↓
D1から部署を取得
  ↓
Vectorizeを部署条件付きで検索
  ↓
D1でも部署を再確認
  ↓
Geminiへ許可済みチャンクだけを渡す
~~~

ユーザーがD1に登録されていない場合は、検索を拒否する。

今回の検証では、人事部のデモユーザーからIT文書を検索し、検索結果の部署が人事だけになることを確認した。

## Slackの非同期処理

Slackのイベント受信時に、Embedding検索やGemini回答生成を待つと3秒制限に抵触する可能性がある。

そのため、次の順番にした。

1. Slack署名を確認する
2. 3秒以内に受付を返す
3. バックグラウンドで部署確認・検索・回答生成を行う
4. Slackのスレッドへ回答を投稿する

大量運用では、ctx.waitUntilからCloudflare Queuesへ拡張する予定である。

## 検索評価

提供された12問を使い、文書単位でRecall@5を計算した。

- Q1〜Q8：部署ごとの単一文書検索
- Q9：複数文書の横断検索
- Q10〜Q11：該当なし回答
- Q12：部署権限

実測結果は次のとおりだった。

| 項目 | 結果 |
|---|---:|
| Q1〜Q9 Recall@5 | 100% |
| Q10〜Q11 該当なし | 合格 |
| Q12 部署権限 | 合格 |
| 自動テスト | 8件中8件成功 |

Q9は、部署単位のアクセス制御を維持したまま、戦略・人事・IT・営業のデモユーザーの結果を評価用に統合した。したがって、1人のユーザーが全社文書を閲覧できることを示す結果ではない。

## 開発中に発生した問題

### 生成モデルの変更

最初に設定したGemini生成モデルが新規ユーザーでは利用できず、APIから新しいモデルへ変更するよう案内された。

設定を環境変数へ分離していたため、モデル名を変更してWorkerを再デプロイするだけで対応できた。

### 無料枠上限

評価中にGemini回答生成の無料枠上限へ到達した。

この経験から、次のフォールバックを追加した。

- 500エラーにしない
- API上限に達したことを利用者へ伝える
- 検索候補の出典を返す
- 該当なし質問は無理に要約しない
- 無限リトライしない

無料ツールを使う課題では、APIを呼べることだけでなく、制限に達したときの動作も重要だと分かった。

## 公開時の安全対策

- APIキーは.envとCloudflare Secretで管理
- .envは.gitignoreで除外
- Slackトークンをソースコードに書かない
- サンプルPDFはGitHubへ含めない
- 本番SharePointの情報を公開しない
- CloudflareのデータベースIDは必要に応じて公開用設定から分離する
- 実測結果はサンプル4文書に対する結果として説明する

## 今後の課題

- 実際のSlack Appとチャンネルを接続する
- SlackユーザーIDと部署の対応表を本番用に準備する
- Cloudflare Queuesによる永続的な非同期処理へ拡張する
- SharePoint / Microsoft Graph連携
- Wordの見出し・段落出典の改善
- PowerPointとOCR
- 役職・個人単位の権限
- BM25とベクトル検索のハイブリッド化
- Q9を本番権限モデルに合わせて評価方法から再確認する

## まとめ

今回の案件7では、RAGの中心はAIモデルだけではなく、文書取込、差分管理、Embeddingのレート制限、データベースとベクトル検索の整合性、権限管理、評価設計にあると分かった。

特に、D1に本文と状態を保存し、Vectorizeに検索用ベクトルを保存する役割分担が、システム全体を理解するうえで重要だった。

また、コードをすべて手作業で読むことよりも、要件・データの流れ・失敗時の動作・検証結果を明確にし、AIエージェントと確認しながら改善することが、今回の開発での大きな学びになった。

## 参照

- Gemini Embeddings API：https://ai.google.dev/api/embeddings
- Gemini Generate Content API：https://ai.google.dev/api/generate-content
- Cloudflare D1：https://developers.cloudflare.com/d1/
- Cloudflare Vectorize：https://developers.cloudflare.com/vectorize/
- Slack Events API：https://api.slack.com/apis/events-api
