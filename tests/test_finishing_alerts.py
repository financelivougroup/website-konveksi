import sqlite3, unittest
from scripts.finishing_alerts import init, process, DAY

class AlertTests(unittest.TestCase):
    def test_baseline_commit_retry_and_gap(self):
        db=sqlite3.connect(':memory:'); init(db)
        sent=[]
        def deliver(*args):
            sent.append(args); return 'receipt'
        cfg=dict(label='label',label_name='PIC',check=['a','b'])
        w: dict = dict(id='w',code='code',product='P',brand='B',sewn=10,finished=1,
               reports=[dict(id='old',qty=1,pic='x',date='2026-12-20')])
        def tick(sec,fn=deliver): process(db,[w],sec,cfg,fn)
        process(db,[w],0,cfg,deliver,True)
        tick(1); self.assertEqual(sent,[])
        w['reports'].append(dict(id='new',qty=3,pic='operator',date='2026-12-22')); w['finished']=4
        with self.assertRaises(RuntimeError): tick(2,lambda *_:None)
        tick(3); tick(3*DAY)
        self.assertEqual(len(sent),1); self.assertIn('Pcs: 3',sent[0][2]); self.assertIn('operator',sent[0][2])
        tick(3*DAY+1); tick(4*DAY)
        self.assertEqual([a[0] for a in sent],['label','a','b']); self.assertIn('6 pcs',sent[1][2])
        w['finished']=10; tick(5*DAY); w['sewn']=11; tick(6*DAY); tick(9*DAY)
        self.assertEqual(len(sent),3); tick(9*DAY+1); self.assertEqual(len(sent),5)
        self.assertNotEqual(sent[1][1],sent[3][1])
