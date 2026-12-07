-- Load the starter storefront catalog into PostgreSQL on first initialization.
WITH inserted AS (
    INSERT INTO products (
        sku, slug, name, description, category, platform,
        price_cents, previous_price_cents, stock, rating,
        tag, icon, theme, image_url, images_json, details_json,
        source_url, featured_rank
    ) VALUES
        (
            'ELDEN-RING', 'elden-ring', 'Elden Ring',
            'Rise, Tarnished, and explore the Lands Between in FromSoftware’s open-world action RPG. Seek the Elden Ring, master demanding combat, and shape your journey through a vast fantasy world.',
            'Games', 'PC', 850000, 1100000, 7, 4.9,
            '−23%', 'ER', 'game-elden',
            'https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/1245620/library_600x900_2x.jpg',
            jsonb_build_array('https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/1245620/library_600x900_2x.jpg'),
            '{}'::jsonb, 'https://store.steampowered.com/app/1245620/ELDEN_RING/', 1
        ),
        (
            'GOW-RAGNAROK', 'gow-ragnarok', 'God of War Ragnarök',
            'Follow Kratos and Atreus through the Nine Realms as they face the approaching Ragnarök. Explore mythic lands and battle Norse gods and monsters in this story-driven action adventure.',
            'Games', 'PS5 / PC', 900000, 1050000, 4, 4.9,
            '−14%', 'GOW', 'game-ragnarok',
            'https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/2322010/library_600x900_2x.jpg',
            jsonb_build_array('https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/2322010/library_600x900_2x.jpg'),
            '{}'::jsonb, 'https://store.steampowered.com/app/2322010/God_of_War_Ragnarok/', 2
        ),
        (
            'BATTLEFIELD-6', 'battlefield-6', 'Battlefield 6',
            'Join an elite Marine Raiders squad in a modern military campaign, then take the fight online in large-scale multiplayer battles with infantry, vehicles, and destructible environments.',
            'Games', 'PC', 920000, NULL, 14, 4.6,
            'NEW', 'BF6', 'game-battlefield',
            'https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/2807960/c12d12ce3c7d217398d3fcad77427bfc9d57c570/header.jpg?t=1794834044',
            jsonb_build_array('https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/2807960/c12d12ce3c7d217398d3fcad77427bfc9d57c570/header.jpg?t=1794834044'),
            '{}'::jsonb, 'https://store.steampowered.com/app/2807960/Battlefield_6/', 3
        ),
        (
            'UNCHARTED-LOT', 'uncharted-lot', 'Uncharted: Legacy of Thieves Collection',
            'Join Nathan Drake and Chloe Frazer in two globe-spanning adventures packed with exploration, cinematic set pieces, and the search for legendary treasure.',
            'Games', 'PC / PS5', 650000, 800000, 5, 4.9,
            '−19%', 'U4', 'game-uncharted',
            'https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/1659420/library_600x900_2x.jpg',
            jsonb_build_array('https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/1659420/library_600x900_2x.jpg'),
            '{}'::jsonb, 'https://store.steampowered.com/app/1659420/UNCHARTED_LEGACY_OF_THIEVES_COLLECTION/', 4
        ),
        (
            'CYBERPUNK-2077', 'cyberpunk-2077', 'Cyberpunk 2077',
            'Become V, a mercenary in Night City, a sprawling metropolis obsessed with power, glamour, and body modification. Shape your story in this open-world action-adventure RPG.',
            'Games', 'PC / Xbox', 780000, NULL, 11, 4.7,
            'POPULAR', '2077', 'game-cyberpunk',
            'https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/1091500/library_600x900_2x.jpg',
            jsonb_build_array('https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/1091500/library_600x900_2x.jpg'),
            '{}'::jsonb, 'https://store.steampowered.com/app/1091500/Cyberpunk_2077/', 5
        ),
        (
            'THE-WITCHER-3-WILD-S0PT', 'the-witcher-3-wild-hunt-s0pt', 'The Witcher 3: Wild Hunt',
            'Explore a vast fantasy world as Geralt of Rivia, tracking monsters and making choices that shape your adventure.',
            'Games', NULL, 650000, 800000, 0, 4.6,
            'NEW', '✦', 'game-elden',
            'https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/292030/library_600x900_2x.jpg',
            jsonb_build_array('https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/292030/library_600x900_2x.jpg'),
            '{"region":"","edition":"Complete Edition","returns":"","warranty":"","condition":""}'::jsonb,
            'https://store.steampowered.com/app/292030/The_Witcher_3_Wild_Hunt/', 5
        ),
        (
            'EA-FC-25', 'ea-fc-25', 'EA Sports FC 25',
            'Build your squad and compete across football modes, including Football Ultimate Team, Career, Clubs, and Rush. Play with clubs and athletes from leagues around the world.',
            'Games', 'PS5 / Xbox', 820000, 990000, 9, 4.5,
            '−17%', 'FC', 'game-sports',
            'https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/2669320/library_600x900_2x.jpg',
            jsonb_build_array('https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/2669320/library_600x900_2x.jpg'),
            '{}'::jsonb, 'https://store.steampowered.com/app/2669320/EA_SPORTS_FC_25/', 6
        ),
        (
            'HOGWARTS-LEGACY', 'hogwarts-legacy', 'Hogwarts Legacy',
            'Explore the wizarding world in the 1800s as a Hogwarts student with a connection to an ancient secret. Discover magical creatures, learn spells, craft potions, and choose your path.',
            'Games', 'PC / PS5', 790000, NULL, 7, 4.8,
            'POPULAR', 'HL', 'game-elden',
            'https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/990080/library_600x900_2x.jpg',
            jsonb_build_array('https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/990080/library_600x900_2x.jpg'),
            '{}'::jsonb, 'https://store.steampowered.com/app/990080/Hogwarts_Legacy/', 7
        ),
        (
            'SPIDER-MAN-2', 'spider-man-2', 'Marvel’s Spider-Man 2',
            'Swing through an expanded Marvel’s New York as Peter Parker and Miles Morales. Face Venom and other threats while balancing two heroes’ lives and protecting the city.',
            'Games', 'PC / PS5', 1050000, NULL, 6, 4.9,
            'NEW', 'SM2', 'game-cyberpunk',
            'https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/2651280/library_600x900_2x.jpg',
            jsonb_build_array('https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/2651280/library_600x900_2x.jpg'),
            '{}'::jsonb, 'https://store.steampowered.com/app/2651280/Marvels_SpiderMan_2/', 8
        ),
        (
            'GTA-VI', 'gta-vi', 'Grand Theft Auto VI',
            'Return to Vice City and the state of Leonida in Rockstar Games’ open-world crime adventure. Follow Jason and Lucia through a story set in modern-day Leonida.',
            'Games', 'PS5 / Xbox Series X|S', 1350000, NULL, 4, 5.0,
            'NEW', 'VI', 'game-cyberpunk',
            'https://www.rockstargames.com/VI/_next/static/media/Official_Cover_Art_landscape.12.uu2irr.2_a.jpg?akim=1&imdensity=1&imwidth=3840',
            jsonb_build_array('https://www.rockstargames.com/VI/_next/static/media/Official_Cover_Art_landscape.12.uu2irr.2_a.jpg?akim=1&imdensity=1&imwidth=3840'),
            '{}'::jsonb, 'https://www.rockstargames.com/VI/out-now', 9
        ),
        (
            'STEAM-CARD', 'steam-card', 'Steam Wallet Gift Card',
            'Add digital funds to a Steam Wallet and use them for games, software, hardware, and other items in the Steam store.',
            'Gift Cards', NULL, 500000, NULL, 30, 5.0,
            'DIGITAL', 'S', 'gift-steam',
            'https://store.fastly.steamstatic.com/public/images/gift/digital_cards_preview.png',
            jsonb_build_array('https://store.fastly.steamstatic.com/public/images/gift/digital_cards_preview.png'),
            '{}'::jsonb, 'https://store.steampowered.com/digitalgiftcards/', 10
        ),
        (
            'PSN-CARD', 'psn-card', 'PlayStation Store Gift Card',
            'Use PlayStation Store credit toward games, add-ons, subscriptions, and other digital content. Check the recipient account region before purchase.',
            'Gift Cards', NULL, 500000, NULL, 24, 5.0,
            'DIGITAL', 'PS', 'gift-playstation',
            'https://gmedia.playstation.com/is/image/SIEPDC/gift-cards-digital-card-keyart-01-en-20oct22',
            jsonb_build_array('https://gmedia.playstation.com/is/image/SIEPDC/gift-cards-digital-card-keyart-01-en-20oct22'),
            '{}'::jsonb, 'https://www.playstation.com/en-us/playstation-gift-cards/', 11
        ),
        (
            'XBOX-CARD', 'xbox-card', 'Xbox Gift Card',
            'Redeem Microsoft account credit for eligible Xbox games, add-ons, apps, and other Microsoft Store purchases.',
            'Gift Cards', NULL, 500000, NULL, 18, 4.9,
            'DIGITAL', 'X', 'gift-xbox',
            'https://img-prod-cms-rt-microsoft-com.akamaized.net/cms/api/am/imageFileData/RE1XYr2?ver=2d4a&q=90&m=6&h=270&w=270&b=%23FFFFFFFF&f=jpg&o=f&aim=true',
            jsonb_build_array('https://img-prod-cms-rt-microsoft-com.akamaized.net/cms/api/am/imageFileData/RE1XYr2?ver=2d4a&q=90&m=6&h=270&w=270&b=%23FFFFFFFF&f=jpg&o=f&aim=true'),
            '{}'::jsonb,
            'https://www.microsoft.com/en-us/p/xbox-gift-card-digital-code/cfq7ttc0k63h/0002', 12
        ),
        (
            'RIOT-CARD', 'riot-card', 'Riot Games Gift Card',
            'Redeem prepaid Riot Points for eligible Riot games. Availability and redemption depend on the account region and card type.',
            'Gift Cards', NULL, 350000, NULL, 20, 4.8,
            'DIGITAL', 'R', 'gift-riot',
            NULL, '[]'::jsonb, '{}'::jsonb,
            'https://www.riotgames.com/en', 13
        ),
        (
            'RACE-10', 'race-10', 'Race Test Loot Crate',
            'Concurrency fixture: exactly 10 units. The automated race test sends 50 simultaneous buyers; exactly 10 must succeed and stock must end at 0, never negative.',
            'Lab Fixtures', 'Test fixture', 100000, NULL, 10, 5.0,
            'TEST', 'R10', 'indigo',
            NULL, '[]'::jsonb, '{}'::jsonb, NULL, 900
        ),
        (
            'LAST-1', 'last-1', 'Last Unit Collector Figure',
            'Single-unit contention fixture: two customers racing for the last unit - exactly one wins.',
            'Lab Fixtures', 'Test fixture', 250000, NULL, 1, 5.0,
            'TEST', 'L1', 'coral',
            NULL, '[]'::jsonb, '{}'::jsonb, NULL, 901
        ),
        (
            'ZERO-0', 'zero-0', 'Sold-Out Limited Edition',
            'Out-of-stock guard fixture: stock is 0, so it can never be added to a bag or ordered.',
            'Lab Fixtures', 'Test fixture', 990000, NULL, 0, 5.0,
            'TEST', 'Z0', 'pink',
            NULL, '[]'::jsonb, '{}'::jsonb, NULL, 902
        ),
        (
            'BULK-500', 'bulk-500', 'Bulk Test Gift Code',
            'Throughput fixture used by the load and failover probes (500 units).',
            'Lab Fixtures', 'Test fixture', 10000, NULL, 500, 5.0,
            'TEST', 'B5', 'cyan',
            NULL, '[]'::jsonb, '{}'::jsonb, NULL, 903
        )
    ON CONFLICT (sku) DO NOTHING
    RETURNING id, stock
)
SELECT record_stock_movement(id, stock, stock, 'seed', NULL)
FROM inserted
WHERE stock > 0;
