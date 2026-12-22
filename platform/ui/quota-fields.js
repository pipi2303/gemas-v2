// Key, label, unit, minimum, maximum, fallback, enforcement.
export const fields=[
 ['rpm','API','req/menit',1,100000,null,true],
 ['parallel','Permintaan serentak','HTTP',1,32,32,true],
 ['pool','Pool worker','koneksi',2,4,4,true],
 ['cpu','CPU worker','%',1,6400,null,false],
 ['ram','RAM worker','MiB',1,1048576,null,false],
 ['database','Database','MiB',1,10000000,null,false],
 ['snapshots','Snapshot platform','MiB',1,10000000,null,false]
]
