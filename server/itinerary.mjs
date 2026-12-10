const destinations = [
  [
    "lumc",
    "莱顿大学医学中心（LUMC）",
    "1 月 25 日 · 莱顿 · 科研创新"
  ],
  [
    "leiden-lumc-tto",
    "莱顿大学与 LUMC 联合技术转移办公室",
    "1 月 25 日 · 莱顿 · 成果转化"
  ],
  [
    "leiden-pharma",
    "莱顿大学药学／生命科学学院",
    "1 月 25 日 · 莱顿 · 科研创新 · 备选"
  ],
  [
    "leiden-training",
    "莱顿生物技术实训中心",
    "1 月 25 日 · 莱顿 · 产业生态 · 备选"
  ],
  [
    "leiden-foundation",
    "莱顿生物科学园基金会",
    "1 月 25 日 · 莱顿 · 产业生态 · 备选"
  ],
  [
    "chdr",
    "人体药物研究中心（CHDR）",
    "1 月 26 日 · 莱顿 · 临床应用"
  ],
  [
    "halix",
    "HALIX 生物制药合同开发与生产公司",
    "1 月 26 日 · 莱顿 · 中试放大"
  ],
  [
    "biopartner",
    "BioPartner Leiden 莱顿生物孵化器",
    "1 月 26 日 · 莱顿 · 成果转化"
  ],
  [
    "stem-gene",
    "荷兰干细胞与基因治疗临床转化中心",
    "1 月 26 日 · 莱顿 · 中试放大 · 备选"
  ],
  [
    "hubrecht",
    "胡布勒支研究所",
    "1 月 27 日 · 乌德勒支 · 科研创新"
  ],
  [
    "maxima",
    "玛西玛公主儿童肿瘤中心",
    "1 月 27 日 · 乌德勒支 · 临床应用"
  ],
  [
    "umc-utrecht",
    "乌德勒支大学医学中心",
    "1 月 27 日 · 乌德勒支 · 备选"
  ],
  [
    "advanced-therapy",
    "先进治疗创新中心",
    "1 月 27 日 · 乌德勒支 · 中试放大 · 备选"
  ],
  [
    "vib",
    "VIB 总部",
    "1 月 29 日 · 根特 · 成果转化"
  ],
  [
    "vib-incubator",
    "VIB 生物孵化器",
    "1 月 29 日 · 根特 · 成果转化"
  ],
  [
    "legend",
    "传奇生物根特生产基地",
    "2 月 1 日 · 根特 · 中试放大"
  ],
  [
    "ghent-hospital",
    "根特大学医院",
    "2 月 1 日 · 根特 · 临床应用"
  ],
  [
    "cell-gen",
    "Cell GEN Therapies 平台",
    "2 月 1 日 · 根特大学医院院内 · 临床应用"
  ]
];
const intercityTrips = [
  [
    "airport-leiden",
    "史基浦机场 → 莱顿中央车站",
    "1 月 23 日晚乘火车。"
  ],
  [
    "leiden-utrecht",
    "莱顿 ↔ 乌德勒支",
    "1 月 27 日往返。"
  ],
  [
    "leiden-ghent",
    "莱顿 → 根特",
    "1 月 28 日下午转场。"
  ],
  [
    "ghent-airport",
    "根特 → 布鲁塞尔机场",
    "2 月 2 日上午乘火车直达机场。"
  ]
];

export async function seedItinerary(client) {
  const source = [
    ["travel-overview", "整体行程规划", "", "overview"],
    ...intercityTrips.map(([id, title, detail]) => [id, title, detail, "transport"]),
    ...["outreach", "research"].flatMap(section =>
      destinations.map(([id, title, detail]) => [section + "-" + id, title, detail, section])),
  ];
  const rows = source.map(([id, title, detail, workstream], position) => ({ id, title, detail, position, workstream }));
  await client.query(`
    INSERT INTO tasks (id,title,detail,due,position,workstream)
    SELECT id,title,detail,'',position,workstream
    FROM jsonb_to_recordset($1::jsonb) AS row(id text,title text,detail text,position integer,workstream text)
    ON CONFLICT (id) DO NOTHING
  `, [JSON.stringify(rows)]);
}
