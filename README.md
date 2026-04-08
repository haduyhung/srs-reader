# SRS Reader

Đọc và phân tích tài liệu SRS (Software Requirements Specification) từ file `.docx` sử dụng [mammoth](https://github.com/mwilliamson/mammoth.js).

## Yêu cầu

- [Node.js](https://nodejs.org/) >= 14

## Cài đặt

```bash
git clone <repo-url>
cd srs-reader
npm install
```

## Cách dùng

```bash
node index.js <đường-dẫn-tới-file.docx>
```

**Ví dụ:**

```bash
node index.js ./docs/srs.docx
node index.js "C:/Users/Admin/Documents/SRS_Project.docx"
```

## Output

Sau khi chạy, tool sẽ tạo thư mục `output/` cùng cấp với file docx, gồm 3 file:

| File | Nội dung |
|------|----------|
| `<tên-file>.txt` | Nội dung văn bản thuần (plain text) |
| `<tên-file>.html` | Nội dung dạng HTML, giữ một phần định dạng gốc |
| `<tên-file>_summary.json` | Tóm tắt: số ký tự, số dòng, danh sách section, warnings |

**Ví dụ terminal output:**

```
Reading SRS document: C:/Users/Admin/Documents/srs.docx

=== SRS Document Summary ===
Total characters : 15420
Total lines      : 312
Sections found   : 18

=== Sections ===
  1 Introduction
    1.1 Purpose
    1.2 Scope
    1.3 Definitions
  2 Overall Description
    2.1 Product Perspective
    2.2 Product Functions
  3 Specific Requirements
    3.1 Functional Requirements
    3.2 Non-Functional Requirements

Output saved to: C:/Users/Admin/Documents/output
```

## Cấu trúc project

```
srs-reader/
├── index.js        # File chính
├── package.json
├── README.md
└── node_modules/
```

## Lưu ý

- Tool tự động nhận diện các section có đánh số kiểu `1.`, `1.1`, `2.3.1`...
- Nếu file docx có nội dung phức tạp (bảng, hình ảnh, text box...), phần đó có thể không được trích xuất đầy đủ — kiểm tra mục `warnings` trong file `_summary.json`.
- Đường dẫn có khoảng trắng cần đặt trong dấu nháy kép `"..."`.
