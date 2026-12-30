// Shared by the merchant form, the review queue and the Worker.
// Only collect pre-screening data. Documents and ID numbers belong with the provider.
export const countries=('AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW').split(' ')
export const isIdentity=service=>service==='KYC'||service==='KYB'
export const consentVersion='identity-v1'
export const steps={
  pending:['review'],
  review:['ready','needs_info','rejected'],
  ready:['referral','review'],
  referral:['review']
}
export const declines={
  duplicate:['Pengajuan ganda','Duplicate application'],
  unsupported:['Layanan belum tersedia untuk profil ini','Service unavailable for this profile'],
  scope:['Kegiatan di luar cakupan layanan','Activity outside service scope']
}
export function fields(service){
  return service==='KYC'?[
    ['name',['Nama lengkap sesuai identitas','Full legal name']],
    ['country',['Negara domisili','Country of residence'],countries],
    ['nationality',['Kewarganegaraan','Nationality'],countries],
    ['document',['Jenis identitas','Identity document'],{
      national:['Kartu identitas nasional','National ID card'],passport:['Paspor','Passport'],residence:['Izin tinggal','Residence permit']
    }],
    ['purpose',['Tujuan penggunaan','Intended use'],{
      goods:['Penjualan barang','Selling goods'],services:['Jasa profesional','Professional services'],digital:['Produk digital','Digital products'],other:['Lainnya','Other']
    }]
  ]:[
    ['name',['Nama resmi badan usaha','Registered business name']],
    ['country',['Negara pendirian','Country of incorporation'],countries],
    ['entity',['Bentuk usaha','Legal structure'],{
      company:['Perseroan','Company'],partnership:['Persekutuan','Partnership'],cooperative:['Koperasi','Cooperative'],foundation:['Yayasan','Foundation'],other:['Lainnya','Other']
    }],
    ['sector',['Bidang usaha','Industry'],{
      retail:['Perdagangan','Commerce'],services:['Jasa','Services'],technology:['Teknologi','Technology'],manufacturing:['Manufaktur','Manufacturing'],other:['Lainnya','Other']
    }],
    ['role',['Peran Anda','Your role'],{
      director:['Direktur atau pengurus','Director or officer'],owner:['Pemilik','Owner'],delegate:['Perwakilan resmi','Authorized representative']
    }],
    ['ownership',['Struktur kepemilikan','Ownership structure'],{
      sole:['Satu pemilik individu','Single individual'],multiple:['Beberapa individu','Multiple individuals'],corporate:['Melibatkan badan hukum','Includes a legal entity'],other:['Struktur lain','Other structure']
    }]
  ]
}
