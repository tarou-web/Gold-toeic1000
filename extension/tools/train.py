# 判定器を学習する。作品ごとに「その作品を抜いて学習→その作品で確かめる」をして、gbm_wo_<作品>.json と gbm_all.json を書き出す
import csv, json, math, os, sys, numpy as np
from sklearn.ensemble import GradientBoostingClassifier
from sklearn.metrics import roc_auc_score
NT = int(sys.argv[1]) if len(sys.argv) > 1 else 120
DEPTH = int(sys.argv[2]) if len(sys.argv) > 2 else 3
rows = [x for fn in os.environ.get('FEATS', 'feats.csv').split(',') for x in csv.reader(open(fn))]
OUTP = os.environ.get('OUTP', 'gbm_')
def grp(t): return 'LK' if t.startswith('ロキ') else 'F2' if t.endswith('#F2') else 'T1' if t.endswith('#T1') else 'T2' if t.endswith('#T2') else 'T3' if t.endswith('#T3') else 'FW' if t.startswith('ファルコン') else 'EG' if t.startswith('アベンジャーズ') else 'WV' if t.startswith('ワンダ') else 'SM' if t.startswith('スパイダー') else 'OT'
g = np.array([grp(x[0]) for x in rows])
r = np.array([[float(v) for v in x[2:]] for x in rows])
y = r[:, 0]; X = r[:, 2:]
NF = int(os.environ.get('NFEAT', X.shape[1])); X = X[:, :NF]  # NFEAT=23 で TEN VAD の手がかりを使わない
names = ("first da sylj syli expd sb conf_i dk aeR pmax tpk plast psep pnx pbl cov voiced silent ons vsec tleft lastgap rel".split() + "t_has t_cur t_max t_min t_rise".split() + "floor lvl orate expo".split())[:NF]
def fit(mask):
    return GradientBoostingClassifier(n_estimators=NT, max_depth=DEPTH, learning_rate=0.1, subsample=0.8, random_state=0).fit(X[mask], y[mask])
def export(m, fn):
    trees = []
    for est in m.estimators_[:, 0]:
        t = est.tree_
        trees.append({"f": t.feature.tolist(), "t": [round(x, 5) for x in t.threshold.tolist()], "l": t.children_left.tolist(), "r": t.children_right.tolist(), "v": [round(x, 6) for x in t.value[:, 0, 0].tolist()]})
    init = float(m.init_.class_prior_[1])
    json.dump({"init": math.log(init / (1 - init)), "lr": m.learning_rate, "trees": trees}, open(fn, 'w'))
for w in os.environ.get('FOLDS', 'EG,WV,SM').split(','):
    m = fit(g != w); p = m.predict_proba(X[g == w])[:, 1]
    print(f"{w} を抜いて学習 → {w} で確かめる: AUC {roc_auc_score(y[g == w], p):.3f}")
    export(m, f'{OUTP}wo_{w}.json')
m = fit(g == g)
imp = sorted(zip(m.feature_importances_, names), reverse=True)[:10]; print("important:", [(n, round(v, 3)) for v, n in imp])
export(m, OUTP + 'all.json'); print("exported")
