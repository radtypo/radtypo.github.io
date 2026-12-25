from lda import *
WA,WB=learn(A),learn(set(songs)-A)
np.set_printoptions(precision=2,suppress=True,linewidth=200)
for k in range(6): print(k+1,'A',WA[k][1],'B',WB[k][1])
pickle.dump((WA,WB),open('../lab/W.pkl','wb'))
