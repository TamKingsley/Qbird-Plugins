// Regenerates the fixture files used for manual checks and screenshots.
// All content is invented: no real document, name or number may be committed.
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  AlignmentType,
  Document,
  HeadingLevel,
  Packer,
  Paragraph,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
} from "docx";
import * as XLSX from "xlsx";

const here = path.dirname(fileURLToPath(import.meta.url));

function cell(text, bold = false) {
  return new TableCell({
    width: { size: 33, type: WidthType.PERCENTAGE },
    children: [new Paragraph({ children: [new TextRun({ text, bold })] })],
  });
}

const docx = new Document({
  creator: "Qbird fixtures",
  title: "预览样例",
  sections: [
    {
      children: [
        new Paragraph({ text: "季度复盘（示例）", heading: HeadingLevel.HEADING_1 }),
        new Paragraph({
          children: [
            new TextRun({
              text: "这份文档只用于验证预览插件的排版效果，所有数据均为虚构。",
            }),
          ],
        }),
        new Paragraph({ text: "一、结论", heading: HeadingLevel.HEADING_2 }),
        new Paragraph({
          text: "示例业务的季度环比增长 12.4%，主要来自华北与华南两个虚构区域。",
          spacing: { after: 120 },
        }),
        new Paragraph({ text: "二、分区域数据", heading: HeadingLevel.HEADING_2 }),
        new Table({
          width: { size: 100, type: WidthType.PERCENTAGE },
          rows: [
            new TableRow({
              children: [cell("区域", true), cell("收入（万元）", true), cell("环比", true)],
            }),
            new TableRow({ children: [cell("华北"), cell("1,280"), cell("+9.1%")] }),
            new TableRow({ children: [cell("华南"), cell("960"), cell("+15.7%")] }),
            new TableRow({ children: [cell("西部"), cell("410"), cell("-2.3%")] }),
          ],
        }),
        new Paragraph({ text: "", spacing: { after: 160 } }),
        new Paragraph({ text: "三、待办", heading: HeadingLevel.HEADING_2 }),
        new Paragraph({ text: "核对西部区域下滑原因", bullet: { level: 0 } }),
        new Paragraph({ text: "补充华南渠道明细", bullet: { level: 0 } }),
        new Paragraph({
          alignment: AlignmentType.RIGHT,
          children: [new TextRun({ text: "示例科技 · 内部演练用", italics: true })],
        }),
      ],
    },
  ],
});

const docxBytes = await Packer.toBuffer(docx);
await writeFile(path.join(here, "sample.docx"), docxBytes);

const book = XLSX.utils.book_new();
const summary = XLSX.utils.aoa_to_sheet([
  ["区域", "一月", "二月", "三月", "合计"],
  ["华北", 420, 431, 429, null],
  ["华南", 305, 318, 337, null],
  ["西部", 141, 133, 136, null],
  ["合计", null, null, null, null],
]);
summary["E2"] = { t: "n", f: "SUM(B2:D2)", v: 1280 };
summary["E3"] = { t: "n", f: "SUM(B3:D3)", v: 960 };
summary["E4"] = { t: "n", f: "SUM(B4:D4)", v: 410 };
summary["B5"] = { t: "n", f: "SUM(B2:B4)", v: 866 };
summary["C5"] = { t: "n", f: "SUM(C2:C4)", v: 882 };
summary["D5"] = { t: "n", f: "SUM(D2:D4)", v: 902 };
summary["E5"] = { t: "n", f: "SUM(E2:E4)", v: 2650 };
summary["!cols"] = [{ wch: 10 }, { wch: 8 }, { wch: 8 }, { wch: 8 }, { wch: 10 }];
XLSX.utils.book_append_sheet(book, summary, "季度汇总");

const detail = XLSX.utils.aoa_to_sheet([
  ["日期", "单据号", "区域", "金额", "备注"],
  ["2026-01-06", "A-1001", "华北", 128.5, "渠道返点"],
  ["2026-01-18", "A-1002", "华南", 76.2, "样品寄送"],
  ["2026-02-03", "A-1003", "华北", 210.0, "季度结算"],
  ["2026-02-21", "A-1004", "西部", 44.8, "物流补差"],
]);
detail["!cols"] = [{ wch: 12 }, { wch: 10 }, { wch: 8 }, { wch: 10 }, { wch: 16 }];
XLSX.utils.book_append_sheet(book, detail, "明细");

XLSX.writeFile(book, path.join(here, "sample.xlsx"));

console.log(`sample.docx  ${(docxBytes.length / 1024).toFixed(0)} KiB`);
console.log("sample.xlsx  written");

// A file with no plugin behind it, to check the "no preview" fallback path.
await writeFile(path.join(here, "sample.qdemo"), "Qbird plugin dispatch fixture\n", "utf8");
