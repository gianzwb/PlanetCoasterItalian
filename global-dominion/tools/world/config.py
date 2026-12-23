"""Scelte editoriali: nazioni, numero di province, nomi italiani, stretti e canali."""

# Territori accorpati a uno Stato sovrano (la chiave è adm0_a3 di Natural Earth)
ATTACH = {
    'GRL': 'DNK', 'FRO': 'DNK', 'PRI': 'USA', 'GUM': 'USA', 'MNP': 'USA', 'VIR': 'USA', 'NCL': 'FRA', 'PYF': 'FRA', 'FLK': 'GBR', 'HKG': 'CHN', 'MAC': 'CHN',
    'ESB': 'CYP', 'WSB': 'CYP', 'CYN': 'CYP', 'CNM': 'CYP', 'ALD': 'FIN', 'IMN': 'GBR', 'JEY': 'GBR', 'GGY': 'GBR', 'USG': 'CUB',
    'KAB': 'KAZ', 'KAS': 'IND', 'SOL': 'SOM', 'CUW': 'NLD', 'ABW': 'NLD', 'VAT': 'ITA', 'SMR': 'ITA', 'MCO': 'FRA', 'LIE': 'CHE', 'BRT': 'EGY', 'SPI': 'ARG',
}
# Territori accorpati il cui nome non deve emergere nel nome della provincia
HIDDEN = {'LIE', 'SMR', 'VAT', 'MCO', 'ESB', 'WSB', 'CNM', 'CYN', 'KAB', 'KAS', 'USG', 'ALD', 'IMN', 'JEY', 'GGY', 'HKG', 'MAC', 'BRT', 'SPI', 'VIR'}
# Terre emerse non giocabili (troppo piccole o disabitate)
DROP = {'GIB', 'ATA', 'UMI', 'MAF', 'SXM', 'SPM', 'PCN', 'ATF', 'KIR', 'MHL', 'MSR', 'BLM', 'AIA', 'VGB', 'CYM', 'BMU', 'HMD', 'SHN', 'IOA', 'IOT', 'NFK', 'COK', 'WLF',
        'TUV', 'NRU', 'NIU', 'ASM', 'CSI', 'PGA', 'CLP', 'ATC', 'SGS', 'TCA', 'KNA', 'GRD', 'BJN', 'SER', 'SCR', 'BRI', 'FSM', 'PLW'}
DROP_UNITS = {'Bouvetøya', 'Isola Bouvet', 'Isole Paracelso', 'isola Macquarie', 'Isola di Lord Howe', 'Tokelau', 'Isole Auckland', 'Isole Campbell',
              'Isole degli Antipodi', 'Isole Chatham', 'Isole Kermadec', 'Isole Snares', 'Isole Bounty', 'Sint Eustatius', 'Saba', 'Laccadive'}
# Riassegnazioni di singole unità amministrative (confini internazionalmente riconosciuti)
UNIT_NATION = {('RUS', 'Repubblica autonoma di Crimea'): 'UKR', ('RUS', 'Sebastopoli'): 'UKR'}

# Numero di province per nazione (le altre: 1). Le unità NE più estese si dividono prima secondo splits.SEEDS.
TARGET = dict(
    USA=108, RUS=106, CHN=102, IND=84, BRA=58, CAN=53, IDN=50, TUR=44, FRA=44, MEX=43, ITA=50, UKR=38, AUS=36, ESP=36, JPN=36, DEU=36, GBR=36, IRN=34, DZA=33, COD=32,
    NGA=32, PHL=32, PAK=30, POL=30, ARG=29, THA=29, ETH=28, KAZ=26, PER=25, COL=25, VNM=25, ZAF=23, MMR=23, SAU=21, TZA=21, AFG=21, SDN=19, AGO=19, EGY=19, VEN=19,
    CHL=19, MOZ=18, KEN=18, ROU=18, BOL=17, SWE=17, LBY=15, MNG=15, TCD=15, MLI=15, NER=15, MDG=15, IRQ=15, NOR=15, MYS=15, BGD=15, GRC=15, ZMB=14, MAR=14, PNG=14,
    CMR=14, YEM=14, FIN=14, CAF=12, UZB=12, CIV=12, NZL=12, ECU=12, UGA=12, NAM=11, SOM=11, SDS=11, PRK=11, BGR=11, KOR=11, PRT=11, DNK=10, MRT=10, BWA=10, PRY=10,
    ZWE=10, OMN=10, BFA=10, GHA=10, LAO=10, BLR=10, SYR=10, KHM=10, TUN=10, NPL=10, CUB=10, HUN=10, AUT=10, CZE=10, IRL=10, SEN=9, TKM=8, COG=8, GIN=8, URY=8, HND=8,
    GTM=8, AZE=8, SRB=8, HRV=8, CHE=8, NLD=8, GAB=7, KGZ=7, NIC=7, JOR=7, GEO=7, LKA=7, DOM=7, TWN=7, BEL=7, GUY=6, TJK=6, MWI=6, BEN=6, ISL=6, LBR=6, PAN=6, ARE=6,
    LTU=6, LVA=6, BIH=6, SVK=6, EST=6, MDA=6, SUR=5, ERI=5, CRI=5, ALB=5, ISR=5, SAH=4, TGO=4, ARM=4, HTI=4, SLE=3, BTN=3, GNB=3, LSO=3, SLB=3, BDI=3, GNQ=3, RWA=3,
    MKD=3, BLZ=3, DJI=3, SLV=3, SVN=3, TLS=3, JAM=3, KOS=3, LBN=3, CYP=3, FJI=2, SWZ=2, MNE=2, BHS=2, VUT=2, GMB=2, PSX=2,
)
# Unità con nome italiano errato o ambiguo in NE: (adm0_a3, name) -> nome
UNIT_FIX = {
    ('KOS', 'Prizren'): 'Prizren', ('KOS', 'Kosovo Polje'): 'Kosovo Polje', ('KOS', 'Priština'): 'Pristina', ('LAO', 'Vientiane [prefecture]'): 'Città di Vientiane', ('ITA', 'Genova'): 'Genova', ('ITA', 'La Spezia'): 'La Spezia', ('ITA', 'Bozen'): 'Bolzano',
    ('MDG', 'Analanjirofo'): 'Analanjirofo', ('MDG', 'Alaotra-Mangoro'): 'Alaotra-Mangoro', ('MDG', 'Bongolava'): 'Bongolava', ('MDG', 'Vakinankaratra'): 'Vakinankaratra', ('MDG', 'Itasy'): 'Itasy',
}
# Nomi di provincia migliori di quelli dell'unità NE più popolosa: (nazione, nome) -> nome
NAME_FIX = {
    ('GBR', 'Southend-on-Sea'): 'Essex e Kent', ('GBR', 'Brighton & Hove'): 'Sussex', ('GBR', 'Portsmouth'): 'Hampshire', ('GBR', 'Stoke-on-Trent'): 'Staffordshire', ('GBR', 'Bournemouth'): 'Dorset e Wiltshire', ('GBR', 'Leicester'): 'Leicestershire',
    ('GBR', 'Nottingham'): 'Nottinghamshire', ('GBR', 'Derry'): 'Ulster Occidentale', ('GBR', 'Belfast'): 'Ulster Orientale', ('GBR', 'Cardiff'): 'Galles Meridionale', ('GBR', 'Liverpool'): 'Merseyside', ('GBR', 'Birmingham'): 'Midlands Occidentali',
    ('MKD', 'Čair'): 'Skopje', ('MKD', 'Municipio di Tetovo'): 'Tetovo', ('MKD', 'Tetovo'): 'Tetovo', ('KWT', 'Capitale'): 'Kuwait', ('VEN', 'Capitale'): 'Caracas', ('PHL', 'Capitale Nazionale'): 'Manila', ('NIC', 'Autonoma Atlantico Nord'): 'Atlantico Nord',
    ('NIC', 'Autonoma Atlantico Sud'): 'Atlantico Sud', ('HRV', 'Zaratina e Sebenico e Tenin'): 'Zara e Sebenico', ('HRV', 'Karlovac e Lika e di Segna'): 'Karlovac e Lika', ('HRV', 'Litoraneo-montana'): 'Quarnero', ('HRV', 'Brod e della Posavina'): 'Slavonia',
    ('TJK', 'Distretti di Subordinazione Repubblicana'): 'Hisor', ('TZA', 'Zanzibar Urbana-Ovest'): 'Zanzibar', ('USA', 'Washington'): 'Maryland e Washington', ('USA', 'Costa del Maine'): 'Nuova Inghilterra Settentrionale', ('NZL', 'Isole dei Tre Re'): 'Northland',
}
# Regioni di Natural Earth complete da usare come nome
REGION_NAMES = {
    'ITA': {'Apulia': 'Puglia', 'Sicily': 'Sicilia'},
    'FRA': {'Hauts-de-France': 'Alta Francia', 'Grand Est': 'Grande Est', "Provence-Alpes-Côte-d'Azur": 'Provenza-Costa Azzurra', 'Auvergne-Rhône-Alpes': 'Alvernia-Rodano-Alpi',
            'Nouvelle-Aquitaine': 'Nuova Aquitania', 'Occitanie': 'Occitania', 'Bourgogne-Franche-Comté': 'Borgogna-Franca Contea', 'Pays de la Loire': 'Paesi della Loira',
            'Bretagne': 'Bretagna', 'Normandie': 'Normandia', 'Corse': 'Corsica', 'Guyane française': 'Guyana francese', 'Réunion': 'Riunione', 'Mayotte': 'Mayotte', 'Centre-Val de Loire': 'Centro-Valle della Loira', 'Île-de-France': 'Île-de-France'},
    'ESP': {'Foral de Navarra': 'Navarra', 'País Vasco': 'Paesi Baschi', 'Aragón': 'Aragona', 'Cataluña': 'Catalogna', 'Extremadura': 'Estremadura', 'Andalucía': 'Andalusia', 'Galicia': 'Galizia',
            'Castilla y León': 'Castiglia e León', 'Valenciana': 'Comunità Valenciana', 'Canary Is.': 'Isole Canarie', 'Islas Baleares': 'Isole Baleari', 'Castilla-La Mancha': 'Castiglia-La Mancia',
            'Asturias': 'Asturie', 'Madrid': 'Madrid', 'Murcia': 'Murcia', 'Cantabria': 'Cantabria', 'La Rioja': 'La Rioja'},
    'GBR': {'Northern Ireland': 'Irlanda del Nord', 'North West': 'Inghilterra Nord-Ovest', 'West Midlands': 'Midlands Occidentali', 'South West': 'Inghilterra Sud-Ovest', 'Eastern': 'Scozia Centrale',
            'North East': 'Inghilterra Nord-Est', 'South Western': 'Scozia Meridionale', 'Yorkshire and the Humber': 'Yorkshire', 'East Midlands': 'Midlands Orientali', 'East': 'Anglia Orientale',
            'South East': 'Inghilterra Sud-Est', 'Wales': 'Galles', 'Highlands and Islands': 'Highlands e Isole', 'Greater London': 'Grande Londra'},
    'PRT': {'Alentejo': 'Alentejo', 'Norte': 'Norte', 'Centro': 'Centro', 'Lisbon': 'Lisbona', 'Algarve': 'Algarve', 'Azzorre e Madera': 'Azzorre e Madera'},
    'LVA': {'Vidzeme': 'Vidzeme', 'Riga': 'Riga', 'Latgale': 'Letgallia', 'Zemgale': 'Semgallia', 'Kurzeme': 'Curlandia'},
    'BEL': {'Flemish': 'Fiandre', 'Walloon': 'Vallonia', 'Capital Region': 'Bruxelles'},
    'IRL': {'Border': 'Ulster e Confine', 'Dublin': 'Dublino', 'South-East': 'Sud-Est', 'South-West': 'Munster', 'West': 'Connacht', 'Midlands': 'Midlands', 'Mid-West': 'Shannon', 'Mid-East': 'Leinster'},
    'HUN': {'Northern Great Plain': 'Grande Pianura Settentrionale', 'Great Southern Plain': 'Grande Pianura Meridionale', 'Western Transdanubia': 'Transdanubio Occidentale', 'Southern Transdanubia': 'Transdanubio Meridionale',
            'Northern Hungary': 'Ungheria Settentrionale', 'Central Transdanubia': 'Transdanubio Centrale', 'Central Hungary': 'Budapest'},
    'JPN': {'Kyushu': 'Kyūshū', 'Shikoku': 'Shikoku', 'Chugoku': 'Chūgoku', 'Kinki': 'Kansai', 'Tohoku': 'Tōhoku', 'Kanto': 'Kantō', 'Hokkaido': 'Hokkaidō', 'Okinawa': 'Okinawa'},
    'PHL': {'Davao (Region XI)': 'Davao', 'Zamboanga Peninsula (Region IX)': 'Zamboanga', 'MIMAROPA (Region IV-B)': 'Mimaropa', 'Dinagat Islands (Region XIII)': 'Caraga', 'Northern Mindanao (Region X)': 'Mindanao Settentrionale',
            'SOCCSKSARGEN (Region XII)': 'Soccsksargen', 'Eastern Visayas (Region VIII)': 'Visayas Orientale', 'Central Luzon (Region III)': 'Luzon Centrale', 'CALABARZON (Region IV-A)': 'Calabarzon', 'Bicol (Region V)': 'Bicol',
            'National Capital Region': 'Manila', 'Ilocos (Region I)': 'Ilocos', 'Cagayan Valley (Region II)': 'Valle del Cagayan', 'Central Visayas (Region VII)': 'Visayas Centrale', 'Western Visayas (Region VI)': 'Visayas Occidentale',
            'Cordillera Administrative Region (CAR)': 'Cordigliera', 'Autonomous Region in Muslim Mindanao (ARMM)': 'Bangsamoro'},
    'UGA': {'Western': 'Uganda Occidentale', 'Central': 'Uganda Centrale', 'Eastern': 'Uganda Orientale', 'Northern': 'Uganda Settentrionale'},
    'GIN': {}, 'BFA': {}, 'NPL': {'Mid-Western': 'Medio Ovest', 'Far-Western': 'Estremo Ovest', 'West': 'Nepal Occidentale', 'Central': 'Nepal Centrale', 'East': 'Nepal Orientale'},
    'VNM': {'Tây Nguyên': 'Altopiani Centrali', 'Tây Bắc': 'Nord-Ovest', 'Bắc Trung Bộ': 'Costa Centro-Nord'},
    'THA': {}, 'LKA': {}, 'AZE': {}, 'SVN': {},
}
# Correzioni all'attributo region
REGION_FIX = {
    ('JPN', None): 'Kyushu', ('GBR', 'West Wales and the Valleys'): 'Wales', ('GBR', 'East Wales'): 'Wales', ('GBR', 'North Eastern'): 'Highlands and Islands',
    ('PRT', 'Norte, Centro'): 'Centro', ('VNM', 'Ðông B?c'): 'Đông Bắc', ('ESP', 'Ceuta'): 'Andalucía', ('ESP', 'Melilla'): 'Andalucía', ('PRT', None): 'Azzorre e Madera',
}
# Unità mai fuse con altre
KEEP = {'Montréal', 'Gaspésie', 'Bioko', 'Kaliningrad', 'Hawaii', 'Isole Falkland', 'Fær Øer', 'Porto Rico', 'Guam', 'Groenlandia', 'Guyana francese', 'Nuova Caledonia', 'Polinesia francese', 'Corsica', 'Sardegna', 'Sicilia', 'Hainan',
        'isole Baleari', 'Canary Is.', 'Islas Baleares', 'Corse', 'Sicily', 'Sardegna', 'Azzorre e Madera', 'Isole Svalbard', 'Tasmania', 'Andamane e Nicobare', 'Okinawa', 'Hokkaido', 'Isola del Principe Edoardo',
        'Repubblica autonoma di Crimea', 'Sachalin', 'Galápagos', 'Creta', 'Riunione', 'Nuova Zemlja', 'Caraibi olandesi', 'Gibilterra', 'Greater London', 'Capital Region', 'Isola di Vancouver', 'Isole Riau', 'Zanzibar', 'Nias'}

NAMES_IT = {
    'USA': 'Stati Uniti', 'COD': 'RD del Congo', 'COG': 'Congo', 'MMR': 'Myanmar', 'CZE': 'Cechia', 'SWZ': 'eSwatini', 'CAF': 'Rep. Centrafricana', 'DOM': 'Rep. Dominicana', 'SAH': 'Sahara Occidentale',
    'STP': 'São Tomé e Príncipe', 'TTO': 'Trinidad e Tobago', 'LCA': 'Santa Lucia', 'VCT': 'Saint Vincent', 'BIH': 'Bosnia ed Erzegovina', 'PSX': 'Palestina',
}
ISO2 = {'KOS': 'xk', 'SAH': 'eh', 'PSX': 'ps', 'FRA': 'fr', 'NOR': 'no'}
ID3 = {'KOS': 'XKX', 'SAH': 'ESH', 'PSX': 'PSE', 'SDS': 'SSD'}  # id pubblico (ISO 3166-1 alpha-3)

UNIT_NAMES = {
    'regione delle Nazioni': 'Nazioni del Sud', 'Spalatino-dalmata': 'Dalmazia', 'Regione spalatino-dalmata': 'Dalmazia', 'Cantone dei Grigioni': 'Grigioni', 'Basilea Città': 'Basilea',  # nomi migliori di quelli in NE
    'Spezia': 'La Spezia', "' autonoma ebraica": "Oblast' ebraica", 'della Čukotka': 'Čukotka', "dell'Hainaut": 'Hainaut', "d'Anversa": 'Anversa', 'Sinkiang': 'Xinjiang', 'Tientsin': 'Tianjin', 'Ningsia': 'Ningxia',
    'degli Chanty-Mansi-Jugra': 'Chanty-Mansi', 'regione autonoma del Tibet': 'Tibet', 'aree tribali di amministrazione federale': 'Aree tribali', 'Federale': 'Distretto Federale', 'Sebastopoli': 'Sebastopoli',
    'Repubblica autonoma di Crimea': 'Crimea', "Magellano e dell'Antartide Cilena": 'Magellano', 'autonoma di Trento': 'Trento', 'Nur-Sultan': 'Astana', 'Wadi al-Jadid': 'Nuova Valle', 'Al-Sharqiyya': 'Provincia Orientale',
    'Territorio del Litorale': 'Litorale', 'Jamalo-Nenec': 'Jamalia', 'Nenec': 'Nenetsia', 'Leningrado': 'San Pietroburgo', 'Sacha-Jacuzia': 'Jacuzia', 'comunità di Madrid': 'Madrid', 'Territorio della Capitale Australiana': 'Canberra',
    'Columbia Britannica': 'Columbia Britannica', "regione dell'Araucanía": 'Araucanía', 'Governatorato del Sinai del Nord': 'Sinai del Nord', 'Governatorato del Sinai del Sud': 'Sinai del Sud', 'Sofia città': 'Sofia', 'Plzeň-město': 'Plzeň', 'Territorio della capitale Islamabad': 'Islamabad',
    "'Adan": 'Aden', 'Osijek e della Baranja': 'Osijek', 'Sisak e della Moslavina': 'Sisak', 'Spalatino-dalmata': 'Dalmazia', "Area occidentale della Sierra Leone": 'Freetown', 'Bujumbura Mairie': 'Bujumbura', 'Repubblica dell\'Altaj': 'Altaj',
    'Tangeri-Tétouan': 'Tangeri', 'Hovedstaden': 'Copenaghen', 'Danimarca meridionale': 'Danimarca Meridionale', 'Sakha': 'Jacuzia', 'Distrito Nacional': 'Santo Domingo', 'Kadiogo': 'Ouagadougou', 'Litorale': 'Litorale',
}

# Colori politici assegnati a mano; gli altri sono calcolati per contrasto con i vicini
COLORS = {
    'USA': '#3f6ea8', 'RUS': '#9a4a3c', 'CHN': '#b8882f', 'IND': '#c07a3a', 'ITA': '#4f9a63', 'FRA': '#4a68b0', 'DEU': '#7d7f86', 'GBR': '#b0505a', 'ESP': '#c9a53c', 'UKR': '#c8b23f', 'POL': '#b86a72', 'TUR': '#5f9e93',
    'JPN': '#b85c6e', 'BRA': '#5a9a4a', 'CAN': '#b0605a', 'AUS': '#c08e3f', 'IRN': '#6f9457', 'SAU': '#4c8a5e', 'EGY': '#bfa356', 'KAZ': '#58a0a8', 'MEX': '#4e8c5c', 'ARG': '#6a9cc4', 'ZAF': '#5f8f4c', 'DZA': '#7a9a58',
    'IDN': '#a85f52', 'PAK': '#4d8767', 'SWE': '#5784b4', 'NOR': '#a45a62', 'FIN': '#86a5c0', 'KOR': '#5277a8', 'PRK': '#a04848', 'ISR': '#6a93c0', 'GRC': '#5c90bf', 'NLD': '#cc7f42', 'BLR': '#7b9160', 'ROU': '#b79a48',
}

# Stretti e canali: spezzate marittime obbligate, valide anche dove la griglia non vede l'acqua. (nome, km d'influenza, punti)
CHANNELS = [
    ('Canale di Suez', [(32.42, 31.55), (32.33, 31.25), (32.31, 30.95), (32.32, 30.70), (32.31, 30.55), (32.38, 30.33), (32.56, 30.05), (32.56, 29.88), (32.60, 29.55)]),
    ('Canale di Panamá', [(-79.95, 9.55), (-79.91, 9.33), (-79.92, 9.22), (-79.80, 9.12), (-79.66, 9.08), (-79.56, 8.95), (-79.50, 8.75)]),
    ('Bosforo', [(29.17, 41.38), (29.13, 41.22), (29.07, 41.13), (29.04, 41.06), (28.99, 40.99), (28.90, 40.88)]),
    ('Dardanelli', [(27.30, 40.62), (26.95, 40.52), (26.68, 40.38), (26.50, 40.22), (26.38, 40.13), (26.20, 40.03), (25.95, 39.98)]),
    ('Øresund', [(12.45, 56.25), (12.62, 56.05), (12.72, 55.85), (12.78, 55.60), (12.75, 55.40), (12.70, 55.20)]),
    ('Grande Belt', [(11.10, 56.05), (10.85, 55.75), (11.02, 55.45), (10.98, 55.20), (10.85, 54.88), (11.10, 54.62), (11.60, 54.42)]),
    ('Canale di Kiel', [(10.35, 54.52), (10.16, 54.40), (9.85, 54.33), (9.60, 54.27), (9.35, 54.12), (9.18, 53.95), (8.95, 53.87)]),
    ('Stretto di Gibilterra', [(-6.30, 35.92), (-5.90, 35.94), (-5.55, 35.98), (-5.20, 36.02), (-4.80, 36.05)]),
    ('Stretto di Hormuz', [(55.55, 26.05), (56.05, 26.45), (56.45, 26.62), (56.80, 26.35), (56.95, 25.85)]),
    ('Bab el-Mandeb', [(42.85, 13.35), (43.22, 12.85), (43.38, 12.55), (43.45, 12.25)]),
    ('Stretto di Malacca', [(98.20, 5.90), (99.60, 4.60), (100.60, 3.30), (101.70, 2.35), (102.60, 1.80), (103.30, 1.25), (103.80, 1.17), (104.25, 1.27), (104.75, 1.50)]),
    ('Stretto di Messina', [(15.68, 38.35), (15.64, 38.22), (15.60, 38.08), (15.55, 37.90)]),
    ('Stretto di Kerč\'', [(36.65, 44.95), (36.55, 45.15), (36.62, 45.35), (36.80, 45.55)]),
    ('Stretto della Sonda', [(104.90, -6.60), (105.55, -6.15), (105.90, -5.85), (106.20, -5.55)]),
    ('Stretto di Bering', [(-169.20, 64.80), (-168.70, 65.90), (-168.50, 66.80)]),
    ('Stretto di Corinto', [(22.85, 38.05), (23.00, 37.92), (23.15, 37.85)]),
]
# Punti di valore strategico: (nome, lng, lat)
STRATEGIC = [
    ('Canale di Suez', 32.55, 29.97), ('Canale di Panamá', -79.7, 9.1), ('Stretto di Gibilterra', -5.45, 36.13), ('Bosforo', 29.0, 41.05), ('Dardanelli', 26.4, 40.15), ('Stretto di Hormuz', 56.3, 27.15),
    ('Stretto di Hormuz', 56.2, 26.1), ('Stretto di Malacca', 103.8, 1.35), ('Stretto di Malacca', 102.25, 2.2), ('Bab el-Mandeb', 43.4, 12.8), ('Bab el-Mandeb', 43.15, 11.6), ('Øresund', 12.55, 55.7), ('Stretto di Messina', 15.6, 38.15),
    ('Stretto di Kerč\'', 36.4, 45.3), ('Varco di Suwałki', 23.0, 54.1), ('Stretto della Sonda', 106.0, -6.0), ('Stretto di Taiwan', 120.2, 23.0), ('Stretto di Tsushima', 129.05, 35.15), ('Capo di Buona Speranza', 18.45, -34.0),
    ('Passo Khyber', 71.2, 34.1), ('Canale di Kiel', 10.1, 54.35), ('Stretto di Magellano', -70.9, -53.1), ('Manica', 1.3, 51.1), ('Golfo di Aden', 45.0, 12.85), ('Stretto di Bering', -166.0, 64.8),
]
# Ponti e tunnel: tratti di terra ammessi sull'acqua (nome, a, b)
BRIDGES = [
    ('Québec', (-71.29, 46.765), (-71.28, 46.725)), ('Trois-Rivières', (-72.56, 46.325), (-72.51, 46.285)), ('Champlain', (-73.56, 45.49), (-73.49, 45.45)), ('Laval', (-73.67, 45.55), (-73.74, 45.62)),
    ('Tago', (-9.18, 38.71), (-9.17, 38.66)), ('Severn', (-2.67, 51.63), (-2.61, 51.56)), ('Humber', (-0.45, 53.74), (-0.45, 53.68)), ('Rio–Niterói', (-43.21, -22.87), (-43.10, -22.88)), ('Golden Gate', (-122.48, 37.79), (-122.49, 37.85)),
    ('Bay Bridge', (-122.39, 37.79), (-122.29, 37.82)), ('Panguil', (123.75, 8.06), (123.80, 8.03)), ('Hangzhou', (121.12, 30.62), (121.15, 30.24)),
    ('Calcide', (23.575, 38.45), (23.615, 38.47)), ('Mackinac', (-84.73, 45.75), (-84.72, 45.88)), ('Maracaibo', (-71.63, 10.60), (-71.45, 10.53)),
    ('Amager', (12.55, 55.70), (12.60, 55.63)), ('Øresund', (12.60, 55.62), (12.95, 55.58)), ('Grande Belt', (10.74, 55.31), (11.22, 55.36)), ('Piccolo Belt', (9.55, 55.50), (9.95, 55.47)), ('Bosforo', (28.95, 41.05), (29.08, 41.05)), ('Dardanelli', (26.60, 40.32), (26.72, 40.30)),
    ('Eurotunnel', (1.15, 51.12), (1.82, 50.92)), ('Seikan', (140.33, 41.20), (140.25, 41.50)), ('Kanmon', (130.92, 33.98), (130.98, 33.92)), ('Seto', (133.80, 34.47), (133.82, 34.33)), ('Causeway', (103.77, 1.50), (103.77, 1.43)),
    ('Re Fahd', (50.10, 26.20), (50.47, 26.17)), ('Suez', (32.25, 30.60), (32.42, 30.60)), ('Panamá', (-79.60, 9.00), (-79.52, 9.05)), ('Rio–Antirio', (21.77, 38.30), (21.78, 38.33)), ('Storebælt', (10.80, 55.31), (11.12, 55.35)),
    ('Hainan', (110.15, 20.25), (110.17, 20.05)),
]

# Omonimie risolte a mano
DUP_NAMES = {('USA', 'Washington'): 'Washington D.C.'}
UNIT_REGION = {('TZA', 'Zanzibar Urbana-Ovest'): 'Zanzibar', ('TZA', 'Zanzibar Centro-Sud'): 'Zanzibar', ('TZA', 'Zanzibar Nord'): 'Zanzibar', ('TZA', 'Pemba Nord'): 'Zanzibar', ('TZA', 'Pemba Sud'): 'Zanzibar', ('GNQ', 'Bioko Nord'): 'Bioko', ('GNQ', 'Bioko Sud'): 'Bioko', ('GNQ', 'Annobón'): 'Bioko'}

# ── Peso geopolitico ──
TIER1 = {'USA', 'RUS', 'CHN'}
TIER2 = {'FRA', 'GBR', 'DEU', 'IND', 'JPN', 'ITA', 'TUR', 'BRA', 'KOR', 'CAN', 'AUS', 'ESP', 'IRN', 'PAK', 'SAU', 'EGY', 'IDN', 'UKR', 'POL', 'ISR', 'MEX', 'PRK'}
CONTINENT = {'RUS': 'europe', 'TUR': 'asia', 'CYP': 'europe', 'GEO': 'asia', 'ARM': 'asia', 'AZE': 'asia', 'MUS': 'africa', 'SYC': 'africa', 'MDV': 'asia', 'EGY': 'africa', 'KAZ': 'asia', 'TLS': 'asia'}

# ── Giacimenti e distretti reali: (lng, lat, raggio km, intensità) ──
OIL = [(49.5, 26.5, 650, 3), (47.5, 30.5, 350, 3), (49, 31.5, 350, 2.6), (54, 24, 300, 2.6), (51.3, 25.3, 150, 3), (56, 21, 300, 1.6), (44, 35.5, 200, 2.2), (49.8, 40.3, 250, 2.6), (52, 46.5, 350, 2.4), (54.5, 39, 250, 1.8), (62, 38, 300, 1.8),
       (73, 61.5, 600, 2.8), (76, 66, 500, 2.8), (53, 55, 350, 1.9), (57, 65, 350, 1.6), (143, 52, 300, 1.8), (113, 60, 400, 1.2), (-102, 32, 400, 2.8), (-95.5, 29.5, 350, 2.6), (-97, 36, 300, 1.8), (-103, 48, 250, 2), (-150, 70, 500, 2.2), (-119, 35.3, 150, 1.6), (-91, 29.5, 250, 2.2), (-105, 42, 250, 1.3),
       (-113, 55.5, 450, 2.6), (-108, 53, 300, 1.4), (-48.5, 47, 250, 1.4), (-93, 18.3, 300, 2.4), (-97, 21, 200, 1.4), (-71.5, 10, 250, 2.6), (-64, 9, 350, 2.6), (-76, 0, 250, 1.8), (-72, 5, 250, 1.6), (-41, -22.5, 250, 2.2), (-38.5, -12.5, 200, 1.2), (-68, -46, 250, 1.6), (-69, -38.5, 250, 1.8), (-63.5, -20, 250, 1.4), (-58, 6.8, 200, 1.6), (-61.4, 10.4, 120, 2),
       (6.5, 5, 250, 2.8), (12.5, -6.5, 300, 2.6), (9.5, -0.5, 250, 2), (9, 3.5, 150, 2), (11.8, -4.5, 200, 2), (6, 31.5, 400, 2.4), (9, 28, 350, 2), (18.5, 29.5, 400, 2.8), (23, 28.5, 250, 1.6), (29.5, 9.5, 300, 2), (17, 8.7, 200, 1.4), (33, 28.5, 150, 1.4), (-2, 4.7, 150, 1.2), (9.5, 33, 200, 1), (47, 15.8, 300, 1.3), (2, 60, 500, 1.8), (5.5, 60, 300, 2), (0, 58, 350, 1.5), (26, 45, 200, 1.2), (24, 49, 150, 1),
       (125, 46.5, 250, 2), (118.5, 37.7, 200, 1.6), (85, 45, 400, 1.9), (82, 40.5, 350, 1.8), (105, 31, 200, 1), (101.5, 1, 250, 2), (104, -3, 200, 1.6), (117, -0.5, 250, 1.8), (114.5, 4.7, 200, 2.4), (112.5, 3.5, 200, 1.6), (103.5, 5, 200, 1.6), (72, 19.5, 250, 1.4), (72.5, 22.5, 200, 1.3), (94.5, 27, 150, 1.4), (69, 27.5, 250, 1.2), (95, 20.5, 200, 1.1), (107.5, 10, 200, 1.4),
       (115.5, -21, 400, 1.8), (140, -28, 300, 1.1), (147.5, -38.5, 150, 1), (131, -12.5, 250, 1.4), (143.5, -6, 200, 1.2), (38, 35.3, 200, 1), (61, 35.5, 200, .9), (32, 1.8, 100, 1), (127.5, -9, 150, 1.6)]
RARE = [(110, 41.7, 300, 3), (115, 25.5, 300, 2.6), (102, 28.3, 250, 1.8), (118, 25, 200, 1.4), (27, -10.8, 350, 3), (29, -2.5, 300, 2.4), (28.5, -4, 200, 1.6), (-115.5, 35.5, 200, 1.6), (-68, -21.5, 350, 2.4), (-67, -24, 250, 1.8), (-68.5, -23.5, 250, 1.8), (-46.9, -19.6, 250, 1.8), (121.5, -29.5, 350, 2), (134, -22.5, 250, 1.4),
        (33.5, 68, 300, 1.7), (117, 71, 450, 1.8), (108, 52, 350, 1), (29.3, -30, 200, .9), (18.5, -32, 200, 1), (38, -17, 250, 1.4), (46, -22, 250, 1.2), (83, 18, 200, 1.3), (76.5, 9.5, 200, 1.2), (104, 22, 200, 1.6), (98, 26, 200, 1.6), (106, 44, 300, 1.3), (-46, 61, 300, 1.5), (20.2, 67.8, 200, 1.4), (75, 48, 300, 1.2), (68, 34, 250, 1.3), (13, -10, 200, .9), (30, -19, 200, 1.1), (15.5, -20, 200, 1), (-71, 48.5, 250, 1)]
MATERIALS = [(7, 51.4, 200, 1.8), (19, 50.3, 200, 1.8), (38, 48.3, 250, 2), (34, 48, 200, 2), (60, 56, 400, 2), (60, 53, 300, 1.8), (87, 54, 350, 2.2), (88, 69, 400, 2.2), (37, 51.5, 250, 1.8), (118.5, -23, 500, 3), (148.5, -22.5, 350, 2), (150.5, -33, 250, 1.6), (-44, -20, 300, 2.4), (-50.3, -6, 350, 2.6), (27.5, -26, 350, 2.4), (30, -25, 250, 2.2), (23, -28, 300, 2), (27.5, -12.8, 250, 2.4), (25.5, -10.8, 250, 2),
             (-70, -23, 400, 2.4), (-70.5, -30, 300, 1.8), (-76, -11, 300, 2), (-72, -15.5, 250, 1.8), (-92.5, 47.5, 250, 1.8), (-81, 38, 250, 1.8), (-80, 40.5, 200, 1.8), (-87, 33.5, 150, 1.3), (-106, 44, 250, 1.5), (-110, 32.5, 250, 1.8), (-114.5, 47, 250, 1.4), (-81, 47, 300, 1.8), (-67, 53.5, 350, 1.8), (-116, 50, 250, 1.4), (-110, 29.5, 250, 1.6), (-102.5, 23.5, 250, 1.6), (112.5, 37.5, 350, 2.4), (123, 41.5, 250, 2), (109, 39, 250, 1.8), (117, 33, 200, 1.2),
             (86, 23, 300, 2.2), (81.5, 21, 250, 1.9), (76.5, 15, 200, 1.5), (106.5, 21.5, 150, 1.3), (117, -9, 200, 1.4), (137, -4, 250, 1.8), (121.8, -3, 250, 1.6), (105.5, 43, 250, 1.6), (73, 49.8, 300, 1.8), (77, 52, 250, 1.6), (62, 52, 250, 1.4), (63.5, 41, 250, 1.5), (-13.5, 11, 250, 1.8), (-12.5, 22.5, 300, 1.6), (-8.5, 32.5, 250, 1.6), (8.5, 34.5, 150, 1.2), (7.5, 18.5, 250, 1.6), (20.3, 67.5, 300, 2), (-4, 14, 300, 1), (-1.8, 6.3, 200, 1.6), (15, -22, 250, 1.4), (24.5, -21, 250, 1.4),
             (30, -18, 250, 1.4), (56.5, 31, 300, 1.4), (33, 39, 250, 1), (22, 38.5, 150, .8), (-5.5, 43, 150, 1.2), (-6.5, 37.7, 150, 1.2), (125.7, 40.5, 250, 1.6), (152, -4, 250, 1.4), (166, -21.5, 200, 2), (129, 62, 500, 1.6), (150, 62, 400, 1.6), (134, 50, 300, 1.2), (131, 43.5, 250, 1.1), (39, 9, 100, .5), (43, 20.5, 200, .9), (67, 33.5, 300, 1), (-63, 7.5, 200, 1.6), (-57, 4.5, 200, 1.3), (-65.5, -18.5, 250, 1.8), (3, 50.4, 100, 1.2), (-1.5, 53.5, 120, 1.3), (6.2, 49.4, 100, 1.2), (17, 62, 250, 1.1), (25, 42.3, 120, .9), (20.8, 44, 150, 1)]
TECH_NATIONS = {'USA', 'JPN', 'KOR', 'TWN', 'DEU', 'FRA', 'GBR', 'CHN', 'ITA', 'NLD', 'CHE', 'SWE', 'FIN', 'ISR', 'SGP', 'BEL', 'AUT', 'DNK', 'IRL', 'CAN', 'ESP', 'CZE', 'MYS', 'POL', 'IND', 'AUS', 'NOR', 'HUN', 'EST', 'LUX', 'BRA', 'MEX', 'RUS', 'VNM', 'THA', 'PHL', 'SVK', 'SVN', 'TUR', 'UKR', 'ROU', 'ARE'}

# Città principali fissate a mano: (nazione, nome della provincia) -> (città, lng, lat, abitanti)
CITY_FIX = {('SDS', 'Equatoria Centrale'): ('Giuba', 31.58, 4.85, 525000), ('SAH', 'Tifariti'): ('Tifariti', -10.567, 26.158, 6000), ('PSX', 'Cisgiordania'): ('Ramallah', 35.206, 31.903, 153000)}

# Fiumi che Natural Earth classifica minori ma di peso strategico: valgono come i maggiori (barriera e tratto marcato)
MAJOR_RIVERS = {'Po', 'Don', 'Donets', 'Dniester', 'Rhône', 'Rhne', 'Garonne', 'Duero', 'Thames', 'Kama', 'Tisa', 'Sava', 'Drava', 'Drau', 'Evros', 'Jordan', 'Sutlej', 'Chenab', 'Yamuna', 'Narmada', 'Krishna', 'Helmand', 'Han', 'Songhua',
                'Hudson', 'Ottawa', 'R. des Outaouais', 'Potomac', 'Savannah', 'Uruguay', 'Limpopo'}
RIVER_BARRIER = 5  # rango massimo dei fiumi che fermano le truppe


def river_rank(p):
    r = 99 if p['scalerank'] is None else int(p['scalerank'])
    return min(r, RIVER_BARRIER) if p['name'] in MAJOR_RIVERS else r


# ── fiumi: esonimi italiani (chiave: nome o nome inglese in Natural Earth) ──
RIVER_IT = {
    'Rhne': 'Rodano', 'Tisa': 'Tibisco', 'R. des Outaouais': 'Ottawa', 'Evros': 'Evros',
    'Rhine': 'Reno', 'Rhein': 'Reno', 'Rhin': 'Reno', 'Nederrijn': 'Reno', 'Danube': 'Danubio', 'Donau': 'Danubio', 'Elbe': 'Elba', 'Seine': 'Senna', 'Loire': 'Loira', 'Garonne': 'Garonna',
    'Rhône': 'Rodano', 'Thames': 'Tamigi', 'Tejo': 'Tago', 'Tajo': 'Tago', 'Tagus': 'Tago', 'Duero': 'Duero', 'Vistula': 'Vistola', 'Wisla': 'Vistola', 'Wisła': 'Vistola', 'Mosel': 'Mosella', 'Moselle': 'Mosella',
    'Meuse': 'Mosa', 'Maas': 'Mosa', 'Scheldt': 'Schelda', 'Dnipro': 'Dnepr', 'Dnepre': 'Dnepr', 'Dniester': 'Dnestr', 'Drau': 'Drava', 'Tisza': 'Tibisco', 'Daugava': 'Daugava', 'Neman': 'Nemunas', 'Volga': 'Volga',
    'Nile': 'Nilo', 'Blue Nile': 'Nilo Azzurro', 'White Nile': 'Nilo Bianco', 'Mountain Nile': 'Nilo Bianco', 'Albert Nile': 'Nilo Alberto', 'Rosetta Branch': 'Nilo di Rosetta', 'Damietta Branch': 'Nilo di Damietta',
    'Euphrates': 'Eufrate', 'Al Furat': 'Eufrate', 'Firat': 'Eufrate', 'Tigris': 'Tigri', 'Dicle': 'Tigri', 'Jordan': 'Giordano', 'Ganges': 'Gange', 'Indus': 'Indo', 'Yangtze': 'Fiume Azzurro', 'Yellow': 'Fiume Giallo', 'Huang': 'Fiume Giallo',
    'Red': 'Fiume Rosso', 'Pearl': 'Fiume delle Perle', 'Salween': 'Saluen', 'Irrawaddy': 'Irrawaddy', 'Irrawaddy Delta': 'Irrawaddy', 'Amazonas': 'Rio delle Amazzoni', 'Orange': 'Orange', 'St. Lawrence': 'San Lorenzo',
    'Lower Tunguska': 'Tunguska Inferiore', 'Ergun': 'Argun', 'Ertis': 'Irtysh', 'Bénoué': 'Benue', 'Black Volta': 'Volta Nero', 'White Volta': 'Volta Bianco', 'Panama Canal': 'Canale di Panamá', 'Suez Canal': 'Canale di Suez',
    'Severnaya Dvina': 'Dvina Settentrionale', 'Severskiy Donets': 'Donec', 'Donets': 'Donec', 'Yenisey': 'Enisej', 'Malyy Yenisey': 'Piccolo Enisej', 'Pechora': 'Pečora', 'Zambezi': 'Zambesi',
}
