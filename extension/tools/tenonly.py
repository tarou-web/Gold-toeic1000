# TEN VAD 入りの記録だけで、T1 で学習→T2 で確かめる（とその逆）。手がかり 23 個と 28 個をくらべる
import csv, numpy as np
from sklearn.ensemble import GradientBoostingClassifier
from sklearn.metrics import roc_auc_score
rows=[x for fn in ['n101.csv','n070.csv'] for x in csv.reader(open(fn)) if '#T' in x[0]]
g=np.array([x[0][-2:] for x in rows]); r=np.array([[float(v) for v in x[2:]] for x in rows]); y=r[:,0]; dt=r[:,1]; X=r[:,2:]
for nf in (23,28):
    for tr,te in (('T1','T2'),('T2','T1')):
        m=GradientBoostingClassifier(n_estimators=120,max_depth=3,subsample=0.8,random_state=0).fit(X[g==tr,:nf],y[g==tr])
        p=m.predict_proba(X[g==te,:nf])[:,1]; mk=g==te
        # 文の始め（first=1）だけの AUC と、答えの前後 0.3秒だけの AUC
        f=X[mk,0]==1; near=np.abs(dt[mk])<0.3
        print(nf,tr,'->',te,'AUC',round(roc_auc_score(y[mk],p),3),'first',round(roc_auc_score(y[mk][f],p[f]),3),'near',round(roc_auc_score(y[mk][near],p[near]),3))
    if nf==28: print('imp TEN', [round(v,3) for v in m.feature_importances_[23:]])
