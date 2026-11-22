# local-design

ローカルで動く簡易ベクターデザインツールです。ブラウザのエディタ、CLI、MCP から同じ `*.design.json` を読み書きし、PNG / SVG を書き出せます。クラウド、アカウント、テレメトリはありません。エディタの UI は英語です。

対象: macOS + Node.js LTS。起動は次のどれか一つです。

```bash
npm ci
npm run dev
# または
npx tsx src/cli/index.ts open ./example.design.json
```

ブラウザで `http://127.0.0.1:4173/?file=/絶対パス/example.design.json` を開きます。パス未指定なら Open 画面から開けます。

## MCP の登録

リポジトリをクローンした絶対パスを `REPO` に置き換えてください。stdio で起動します。

Claude Code (`~/.claude.json` またはプロジェクトの `.mcp.json`):

```json
{
  "mcpServers": {
    "local-design": {
      "command": "npx",
      "args": ["tsx", "src/mcp/index.ts"],
      "cwd": "REPO"
    }
  }
}
```

Cursor (`~/.cursor/mcp.json`):

```json
{
  "mcpServers": {
    "local-design": {
      "command": "npx",
      "args": ["tsx", "/絶対パス/local-design/src/mcp/index.ts"]
    }
  }
}
```

ビルド後は `node dist/mcp/index.js` でも同じです。

## CLI 例

```bash
npx tsx src/cli/index.ts create ./poster.design.json --name ポスター
npx tsx src/cli/index.ts add-node ./poster.design.json --type rect --x 40 --y 40 --width 120 --height 80 --fill '#4A90D9'
npx tsx src/cli/index.ts add-node ./poster.design.json --type text --x 40 --y 140 --content '見出し'
npx tsx src/cli/index.ts list-nodes ./poster.design.json
npx tsx src/cli/index.ts group ./poster.design.json <id> <id>
npx tsx src/cli/index.ts ungroup ./poster.design.json <group-id>
npx tsx src/cli/index.ts add-frame ./poster.design.json --name 'Frame 2'
npx tsx src/cli/index.ts export-png ./poster.design.json --out ./poster.png --scale 2 --transparent
npx tsx src/cli/index.ts export-svg ./poster.design.json --out ./poster.svg --nodes <id>
npx tsx src/cli/index.ts open ./poster.design.json
```

## エディタ

ツールバーは Select / Rectangle / Ellipse / Line / Pen / Text / Image のアイコン（ツールチップ付き）です。操作は Undo / Redo / Group / Ungroup / Save / Export。左パネルは Frames と Layers、右パネルは Properties。書き出しダイアログは Export です。

- 未保存はステータスバーに Unsaved と出ます。
- 外部でファイルが変わると警告し、Reload で読み直します。未保存の変更は破棄されます。
- 書き出しに失敗すると Export failed と出し、出力先の確認を促します。

## ファイル形式

1 ファイル = 1 文書。拡張子は `.design.json`。SVG に近い JSON です。

- `version` / `name` / `revision`
- `pages[]` → `frames[]`（アートボード）→ `children[]`（ノード）
- ノード種別: `rect` `ellipse` `line` `path` `text` `image` `group`
- 共通: `id` `name` `x` `y` `width` `height` `rotation` `opacity` `visible` `locked`
- 塗り・線は `#RGB` / `#RRGGBB` / `#RRGGBBAA` または `null`
- `path.d` はノードローカル座標の SVG パス
- `image.src` は data URL または文書からの相対パス

既定値で未確定のものは `src/constants.ts` に集約しています。新規ノード名の既定は Rectangle / Ellipse / Line / Path / Text / Image / Group、文書名は Untitled、フレームは Frame 1 です。

## 同時編集

- CLI / MCP / エディタはどれもディスク上の JSON を直接読み書きします。エディタが開いていなくても操作できます。
- 保存は一時ファイルへ書いたあと `rename` するので、読み取り中に途中の JSON は見えません。
- 同時に書いた場合は **後から完了した書き込みが残ります**。マージはしません。
- エディタはファイルを監視します。自分の保存以外の変更なら自動で読み直します。未保存の編集があるときに外部変更が入ると警告し、自動では上書きしません。
- エディタは 400ms の自動保存です。短い間隔の外部書き込みと重なると、後勝ちになります。

## テスト

```bash
npm ci
npm test
```
