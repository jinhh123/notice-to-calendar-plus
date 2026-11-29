# -*- coding: utf-8 -*-
"""
test_contract.py —— AI 返回字段契约测试

依据：src/modules/parser.js 的 parseText() 字段定义
（项目当前没有 docs/api.md，契约以前端代码为准）

用法：
    python test_contract.py

退出码：
    0 = 全部通过
    1 = 存在字段/类型/格式问题

【练习用】把下面 sample_result() 里的 "title" 改成 "tile"，再运行，
即可看到 FAIL（缺少字段：title）；改回 "title" 再运行即 PASS。
"""

from __future__ import annotations

import re
import sys

# parser.js 中 result 依赖的字段（AI 提取 + 前端补齐后）
REQUIRED_FIELDS = [
    "title",
    "time",
    "isDuration",
    "startDate",
    "endDate",
    "items",
    "unit",
    "credit",
    "location",
]

DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")


def sample_result() -> dict:
    """模拟一次「AI 提取 + parser.js 补齐」之后的 result。"""
    return {
        "title": "开题报告提交",
        "time": "11月30日下午3点",
        "isDuration": False,
        "startDate": "",
        "endDate": "",
        "items": ["学生证", "U盘"],
        "unit": "计算机学院",
        "credit": "",
        "location": "教学楼A101",
    }


def validate(result) -> list[str]:
    """返回错误列表；空列表表示通过。"""
    if not isinstance(result, dict):
        return ["返回结果不是对象（dict）"]

    errors: list[str] = []

    for field in REQUIRED_FIELDS:
        if field not in result:
            errors.append(f"缺少字段：{field}")

    if "items" in result and not isinstance(result["items"], list):
        errors.append("items 必须是数组")

    if "isDuration" in result and not isinstance(result["isDuration"], bool):
        errors.append("isDuration 必须是布尔值")

    if "title" in result and not str(result["title"]).strip():
        errors.append("title 不能为空")

    for key in ("startDate", "endDate"):
        value = result.get(key, "")
        if value and not DATE_RE.match(str(value)):
            errors.append(f"{key} 必须为 YYYY-MM-DD，实际：{value!r}")

    return errors


def main() -> int:
    # Windows 控制台默认 GBK，统一 UTF-8 兜底，避免符号/中文报 UnicodeEncodeError
    if hasattr(sys.stdout, "reconfigure"):
        try:
            sys.stdout.reconfigure(encoding="utf-8", errors="replace")
        except Exception:
            pass

    result = sample_result()
    errors = validate(result)

    print("=" * 46)
    print("AI 字段契约测试（依据 parser.js）")
    print("=" * 46)

    for field in REQUIRED_FIELDS:
        print(f"  {field:<12} {'OK' if field in result else 'MISSING'}")

    print("-" * 46)

    if errors:
        print("FAIL")
        for item in errors:
            print("  x", item)
        return 1

    print("PASS：所有字段与类型符合契约")
    return 0


if __name__ == "__main__":
    sys.exit(main())
