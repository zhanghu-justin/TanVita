const tasks = [
  ["publicity-emblem", "队徽", "从附件中挑选队徽方案，记下选定的文件名。透明 PNG 可用于队旗和推文排版。"],
  ["publicity-flag", "队旗", "确定旗面尺寸，上传含队名和队徽的排版稿，记录送印版本。"],
  ["publicity-merch", "文创", "列出拟制作的品类、数量和预算，选定后附设计稿或打样图。"],
  ["publicity-wechat", "公众号", "列出行前推文的选题、撰稿人和拟发布时间，发布后补上文章链接。"],
];

export async function seedPublicity(client) {
  for (const [position, [id, title, detail]] of tasks.entries()) {
    await client.query(`INSERT INTO tasks (id,title,detail,due,position,workstream)
      VALUES ($1,$2,$3,'',$4,'publicity') ON CONFLICT (id) DO NOTHING`, [id, title, detail, position]);
  }
}
