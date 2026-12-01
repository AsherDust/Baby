#!/usr/bin/env python3
"""
scripts/ 里两个生成数据的脚本：不联网的那部分（解析 WHO 的表、整理故事正文）的测试，
再看看仓库里的 data/growth.js 和脚本的取点规则对不对得上。tests/run.sh 会跑：

  python3 -B tests/scripts_test.py
"""
import json
import re
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / 'scripts'))
sys.dont_write_bytecode = True

import build_growth as growth  # noqa: E402
import build_stories as stories  # noqa: E402


class GrowthTable(unittest.TestCase):
    def test_table_by_sex_and_day_up_to_two_years(self):
        text = 'sex\tage\tl\tm\ts\n1\t0\t0.3487\t3.3464\t0.14602\n2\t0\t0.3809\t3.2322\t0.14171\n1\t731\t1\t2\t3\n3\t0\t1\t1\t1'
        self.assertEqual(growth.table(text), {'boy': {0: (0.3487, 3.3464, 0.14602)}, 'girl': {0: (0.3809, 3.2322, 0.14171)}},
                         '1 是男宝、2 是女宝；超过 730 天、不认识的性别都不要')

    def test_committed_data_matches_the_sampling(self):
        src = (ROOT / 'data' / 'growth.js').read_text()
        data = json.loads(re.search(r'growthStandard = (\{.*\});', src).group(1))
        days = list(range(0, growth.MAX_DAY + 1, growth.STEP))
        if days[-1] != growth.MAX_DAY:
            days.append(growth.MAX_DAY)
        self.assertEqual(data['days'], days, 'data/growth.js 按脚本的规则每周一个点、到 730 天')
        for key in growth.FILES:
            for sex in ('boy', 'girl'):
                self.assertEqual(len(data[key][sex]), len(days), f'{key} {sex} 每个点都有 L、M、S')
                self.assertTrue(all(len(lms) == 3 for lms in data[key][sex]))


class StoryText(unittest.TestCase):
    def test_zh_helper_words_typos_and_spaces(self):
        self.assertEqual(stories.zh('他显著著急，走罢。　妺妺'), '他显著着急，走吧。妹妹', '作助词的「著」「罢」换掉，「显著」不动；错字、全角空格')

    def test_de_di_only_where_it_means_de(self):
        self.assertEqual(stories.de_di('我底心，到底'), '我的心，到底')

    def test_old_style_punctuation(self):
        self.assertEqual(stories.old_style('他说‘好’．'), '他说“好”。')

    def test_curly_quotes_and_elided_apostrophes(self):
        self.assertEqual(stories.curly('"Hello," she said. \'Tis fine, it\'s "ok".'), '“Hello,” she said. ’Tis fine, it’s “ok”.')

    def test_en_paras_drops_illustrations_notes_and_marks(self):
        text = '_Once_ upon a time--there\nwas a bear.[*]\n\n[Illustration: bear]\n\n* A note.\n\n"Hi," said Pooh.'
        self.assertEqual(stories.en_paras(text), ['Once upon a time—there was a bear.', '“Hi,” said Pooh.'])

    def test_blocks_keeps_text_and_drops_licence_footer(self):
        html = '<h2>第一章</h2><p>甲<br>乙</p><div class="noprint">x</div><p>丙</p><p>尾</p><img class="PD-icon">'
        self.assertEqual(stories.blocks(html), [('h', '第一章'), ('p', '甲'), ('p', '乙'), ('p', '丙')],
                         '<br> 分行；不打印的、版权图标前那段说明都不要')

    def test_minutes_by_reading_speed(self):
        self.assertEqual([stories.minutes(['字' * 520], 'zh'), stories.minutes(['w ' * 280], 'en'), stories.minutes(['a'], 'en')], [2, 2, 1])


if __name__ == '__main__':
    result = unittest.main(exit=False, verbosity=0).result
    print(f'生成数据的脚本：{result.testsRun - len(result.failures) - len(result.errors)} 通过，{len(result.failures) + len(result.errors)} 失败')
    sys.exit(0 if result.wasSuccessful() else 1)
