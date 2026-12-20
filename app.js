        let myUserId = null;
        const SUPABASE_URL = 'https://ddmqdxcxukcylafkgyxb.supabase.co';
        const SUPABASE_ANON_KEY = 'sb_publishable_RJdWsL2MA1uJ9ZdyXdso-w_GQW2Cbol';

        let supabaseClient = null;
        let map = null;
        let markersGroup = null;
        let tempMarker = null;
        
        let streetLayer = null;
        let esriHybridLayer = null;
        let currentTileLayer = null; 
        let isSatellite = false; 
        
        let isDarkTheme = true;
        let allMarkersData = []; 
        let lastSubmitTime = 0;   
        const markerInstances = Object.create(null); 

        let heatLayer = null;
        let isHeatmapActive = false;

        function escapeHTML(str) {
            if (!str) return '';
            return str.replace(/[&<>'"]/g, function(tag) {
                const charsToReplace = {
                    '&': '&amp;',
                    '<': '&lt;',
                    '>': '&gt;',
                    "'": '&#39;',
                    '"': '&quot;'
                };
                return charsToReplace[tag] || tag;
            });
        }

        function showStartupError(message) {
            const button = document.getElementById('map-load-more');
            document.getElementById('map-load-text').textContent = message;
            button.textContent = 'Reload page';
            button.onclick = () => window.location.reload();
            button.hidden = false;
        }

        window.addEventListener('DOMContentLoaded', async () => {
            initCommentCounter();

            if (!window.loveMapBase || typeof window.L?.markerClusterGroup !== 'function') {
                showStartupError('Map tools failed to load.');
                return;
            }

            initMap();

            if (typeof window.supabase?.createClient !== 'function') {
                showStartupError('Marker service failed to load.');
                return;
            }

            await initSupabase();
            if (!supabaseClient) {
                showStartupError('Marker service could not start.');
                return;
            }

            await loadMarkers();
        });

        function initCommentCounter() {
            const commentField = document.getElementById('form-comment');
            const counter = document.getElementById('comment-counter');

            function updateCommentCounter() {
                const limit = commentField.maxLength;
                const remaining = limit - commentField.value.length;

                counter.textContent = `${remaining}/${limit}`;
            }

            commentField.addEventListener('input', updateCommentCounter);

            commentField.form.addEventListener('reset', () => {
                queueMicrotask(updateCommentCounter);
            });

            updateCommentCounter();
        }

            async function initSupabase() {
                if (SUPABASE_ANON_KEY === 'INSERT_YOUR_PUBLISHABLE_KEY_HERE' || !SUPABASE_ANON_KEY) {
                    showToast('Insert your Supabase Anon Key in the code!', 'error');
                    return;
                }

                try {
                    supabaseClient = supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
                    
                    const { data: { session } } = await supabaseClient.auth.getSession();
                    if (!session) {
                        const { data, error } = await supabaseClient.auth.signInAnonymously();
                        if (error) throw error;
                        myUserId = data.user.id;
                    } else {
                        myUserId = session.user.id;
                    }
                    
                } catch (err) {
                    console.error("Supabase init/auth error:", err);
                    showToast('Could not start your session. Please reload the page.', 'error');
                }
            }

        function initMap() {
                const base = window.loveMapBase;
                map = base.map;
                streetLayer = base.streetLayer;
                currentTileLayer = streetLayer;

                esriHybridLayer = L.layerGroup([
                    L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {
                        attribution: '&copy; Esri',
                        maxZoom: 19
                    }),
                    L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}', {
                        maxZoom: 19
                    })
                ]);

                const MapTypeControl = L.Control.extend({
                    options: { position: 'bottomleft' },
                    onAdd: function(map) {
                        const container = L.DomUtil.create('button', 'map-type-toggle leaflet-bar leaflet-control');
                        container.type = 'button';
                        
                        container.style.backgroundImage = "url('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/4/5/8')"; 
                        container.title = "Switch to Satellite";
                        
                        const label = L.DomUtil.create('span', 'map-type-label', container);
                        label.textContent = 'Satellite';

                        L.DomEvent.disableClickPropagation(container);
                        L.DomEvent.disableScrollPropagation(container);

                        container.onclick = function(e) {
                            e.stopPropagation();
                            toggleMapType(container, label);
                        };

                        return container;
                    }
                });
                map.addControl(new MapTypeControl());

                markersGroup = L.markerClusterGroup({
                    maxClusterRadius: 60,
                    spiderfyOnMaxZoom: true,
                    showCoverageOnHover: false,
                    zoomToBoundsOnClick: true
                }).addTo(map);

            map.on('click', onMapClick);
            
            (async function locateUserSilently() {
                const urlParams = new URLSearchParams(window.location.search);
                if (urlParams.get('marker')) return; 
                let userMoved = false;
                map.once('movestart click popupopen', () => { userMoved = true; });

                const providers = [
                    async () => {
                        const res = await fetch('https://get.geojs.io/v1/ip/geo.json');
                        if (!res.ok) throw new Error(`GeoJS HTTP error: ${res.status}`);
                        const data = await res.json();
                        if (data.latitude && data.longitude) {
                            return [parseFloat(data.latitude), parseFloat(data.longitude)];
                        }
                        throw new Error('GeoJS missing coordinates');
                    },
                    async () => {
                        const res = await fetch('https://ipinfo.io/json');
                        if (!res.ok) throw new Error(`IPinfo HTTP error: ${res.status}`);
                        const data = await res.json();
                        if (data.loc) {
                            const [lat, lon] = data.loc.split(',');
                            return [parseFloat(lat), parseFloat(lon)];
                        }
                        throw new Error('IPinfo missing coordinates');
                    },
                    async () => {
                        const res = await fetch('https://freeipapi.com/api/json');
                        if (!res.ok) throw new Error(`FreeIPAPI HTTP error: ${res.status}`);
                        const data = await res.json();
                        if (data.latitude && data.longitude) {
                            return [parseFloat(data.latitude), parseFloat(data.longitude)];
                        }
                        throw new Error('FreeIPAPI missing coordinates');
                    }
                ];

                for (const getCoords of providers) {
                    try {
                        const coords = await getCoords();
                        if (coords) {
                            if (userMoved) return;
                            map.setView(coords, 12, { animate: false });
                            return;
                        }
                    } catch (err) {
                        console.warn('IP Geolocation fallback:', err.message);
                    }
                }
            })();

            if (L.Control && L.Control.geocoder) {
                const photon = L.Control.Geocoder.photon();
                let searchTarget = null;

                function clearSearchTarget() {
                    searchTarget?.remove();
                    searchTarget = null;
                }

                map.on('click popupopen', clearSearchTarget);

                const searchPlaces = async (query, { signal } = {}) => {
                    const results = await photon.geocode(query, { signal });
                    const text = query.trim().toLowerCase();
                    const priority = result => {
                        const p = result.properties || {};
                        return p.type === 'city' && p.name?.toLowerCase() === text ? 1 : 0;
                    };

                    const seen = new Set();
                    const places = [];

                    for (const result of results.sort((a, b) => priority(b) - priority(a))) {
                        const p = result.properties || {};
                        const address = [p.street, p.housenumber].filter(Boolean).join(' ');
                        const parts = [p.name, address, p.city, p.state, p.country];
                        const name = [...new Set(parts.filter(Boolean))].join(', ') || result.name;
                        if (!name) continue;

                        const area = ['city', 'district', 'county', 'state'].includes(p.type);
                        const key = area ? name.toLowerCase() : name + '|' + result.center.toString();
                        if (seen.has(key)) continue;
                        seen.add(key);
                        places.push({ ...result, name });
                        if (places.length === 5) break;
                    }
                    return places;
                };

                const geocoder = L.Control.geocoder({
                    geocoder: {
                        geocode: searchPlaces,
                        suggest: searchPlaces
                    },
                    position: 'topleft',
                    defaultMarkGeocode: false,
                    placeholder: 'Enter address or place...',
                    errorMessage: 'Nothing found',
                    suggestMinLength: 2,
                    suggestTimeout: 400,
                    collapsed: false
                })
                .on('markgeocode', function(e) {
                    const result = e.geocode;

                    if (!result || !result.center) return;

                    clearSearchTarget();
                    map.closePopup();
                    const p = result.properties || {};
                    const point = p.type === 'house' || p.housenumber ||
                        ['building', 'amenity', 'shop', 'tourism', 'office'].includes(p.osm_key);
                    const bounds = result.bbox;

                    if (point) {
                        map.flyTo(result.center, 18, { duration: 1.2 });
                        searchTarget = L.circleMarker(result.center, {
                            radius: 11,
                            color: '#0284c7',
                            weight: 4,
                            fillColor: '#7dd3fc',
                            fillOpacity: 0.45,
                            interactive: false
                        }).addTo(map);
                    } else if (bounds?.isValid() && !bounds.getNorthEast().equals(bounds.getSouthWest())) {
                        map.flyToBounds(bounds, { duration: 1.2, padding: [24, 24], maxZoom: 15 });
                    } else {
                        map.flyTo(result.center, p.type === 'city' ? 12 : 15, { duration: 1.2 });
                    }

                    const name = String(result.name || 'Location')
                        .split(',')[0];

                    showToast(`Found: ${name}`, 'success');
                })
                .on('errorsuggest errorgeocode', function(e) {
                    console.warn('Search request failed:', e.error);
                    showToast('Search is temporarily unavailable.', 'error');
                })
                .addTo(map);

                const geocoderContainer = geocoder.getContainer();
                L.DomEvent.disableScrollPropagation(geocoderContainer);
                const input = geocoderContainer.querySelector('input');

                const form = geocoderContainer.querySelector(
                    '.leaflet-control-geocoder-form'
                );

                if (input && form) {
                    const clearBtn = document.createElement('button');

                    clearBtn.type = 'button';
                    clearBtn.className = 'geocoder-clear-btn';
                    clearBtn.textContent = '×';
                    clearBtn.setAttribute('aria-label', 'Clear search');

                    form.appendChild(clearBtn);

                    input.addEventListener('input', () => {
                        if (!input.value) {
                            geocoder._lastGeocode = '';
                            clearSearchTarget();
                        }

                        clearBtn.style.display = input.value.length
                            ? 'block'
                            : 'none';
                    });

                    clearBtn.addEventListener('click', () => {
                        input.value = '';

                        input.dispatchEvent(
                            new Event('input', { bubbles: true })
                        );

                        input.dispatchEvent(
                            new KeyboardEvent('keydown', {
                                key: 'Escape',
                                bubbles: true
                            })
                        );

                        input.focus();
                    });
                }
            }

            L.control.zoom({ position: 'bottomright' }).addTo(map);

            const FilterControl = L.Control.extend({
                options: { position: 'topleft' },
                onAdd: function (map) {
                    const container = L.DomUtil.create('div', 'leaflet-bar leaflet-control custom-filter-control relative');
                    
                    const btn = L.DomUtil.create('button', 'custom-filter-button', container);
                    btn.type = 'button';
                    btn.innerHTML = '<i class="fa-solid fa-filter text-lg"></i>';
                    btn.title = 'Filter Markers';
                    btn.setAttribute('aria-label', 'Filter markers');

                    const panel = L.DomUtil.create('div', 'filter-panel hidden custom-scrollbar text-sm', container);
                    panel.id = 'map-filters';
                    btn.setAttribute('aria-controls', panel.id);
                    btn.setAttribute('aria-expanded', 'false');
                    
                    L.DomEvent.disableClickPropagation(container);
                    L.DomEvent.disableScrollPropagation(container);

                    panel.innerHTML = `
                        <div class="flex items-center justify-between mb-3">
                            <strong>Filters</strong>
                            <button type="button" class="filter-close text-gray-400" aria-label="Close filters">
                                <i class="fa-solid fa-xmark text-lg"></i>
                            </button>
                        </div>
                        <div class="mb-4">
                            <div class="flex justify-between items-center mb-2">
                                <h4 class="font-bold text-rose-500"><i class="fa-solid fa-location-dot"></i> Places</h4>
                                <button class="text-xs text-gray-400 hover:text-rose-400 underline" onclick="clearFilters('filter-place')">Clear</button>
                            </div>
                            <div class="grid grid-cols-2 gap-2 text-xs">
                                <label class="flex items-center gap-1.5 cursor-pointer hover:text-rose-400 transition"><input type="checkbox" value="home" class="filter-place text-rose-600 rounded bg-gray-700 border-gray-600"> 🏡 Home</label>
                                <label class="flex items-center gap-1.5 cursor-pointer hover:text-rose-400 transition"><input type="checkbox" value="hotel" class="filter-place text-rose-600 rounded bg-gray-700 border-gray-600"> 🏨 Hotel</label>
                                <label class="flex items-center gap-1.5 cursor-pointer hover:text-rose-400 transition"><input type="checkbox" value="outdoor" class="filter-place text-rose-600 rounded bg-gray-700 border-gray-600"> 🌳 Outdoor</label>
                                <label class="flex items-center gap-1.5 cursor-pointer hover:text-rose-400 transition"><input type="checkbox" value="car" class="filter-place text-rose-600 rounded bg-gray-700 border-gray-600"> 🚗 Car</label>
                                <label class="flex items-center gap-1.5 cursor-pointer hover:text-rose-400 transition"><input type="checkbox" value="other" class="filter-place text-rose-600 rounded bg-gray-700 border-gray-600"> 📍 Other</label>
                            </div>
                        </div>
                        <div class="border-t border-gray-700/50 my-3"></div>

                        <div class="mb-4">
                            <div class="flex justify-between items-center mb-2">
                                <h4 class="font-bold text-rose-500"><i class="fa-solid fa-clock"></i> Time of Day</h4>
                                <button class="text-xs text-gray-400 hover:text-rose-400 underline" onclick="clearFilters('filter-when')">Clear</button>
                            </div>
                            <div class="grid grid-cols-2 gap-2 text-xs">
                                <label class="flex items-center gap-1.5 cursor-pointer hover:text-rose-400 transition"><input type="checkbox" value="day" class="filter-when text-rose-600 rounded"> ☀️ Day</label>
                                <label class="flex items-center gap-1.5 cursor-pointer hover:text-rose-400 transition"><input type="checkbox" value="night" class="filter-when text-rose-600 rounded"> 🌙 Night</label>
                                <label class="flex items-center gap-1.5 cursor-pointer hover:text-rose-400 transition"><input type="checkbox" value="sunset" class="filter-when text-rose-600 rounded"> 🌅 Sunset</label>
                                <label class="flex items-center gap-1.5 cursor-pointer hover:text-rose-400 transition"><input type="checkbox" value="dawn" class="filter-when text-rose-600 rounded"> 🌄 Dawn</label>
                            </div>
                        </div>
                        <div class="border-t border-gray-700/50 my-3"></div>

                        <div class="mb-4">
                            <div class="flex justify-between items-center mb-2">
                                <h4 class="font-bold text-rose-500"><i class="fa-solid fa-tags"></i> Atmosphere</h4>
                                <button class="text-xs text-gray-400 hover:text-rose-400 underline" onclick="clearFilters('filter-atmosphere')">Clear</button>
                            </div>
                            <div class="grid grid-cols-2 gap-2 text-xs">
                                <label class="flex items-center gap-1.5 cursor-pointer hover:text-rose-400 transition"><input type="checkbox" value="romantic" class="filter-atmosphere text-rose-600 rounded"> ❤️ Romantic</label>
                                <label class="flex items-center gap-1.5 cursor-pointer hover:text-rose-400 transition"><input type="checkbox" value="extreme" class="filter-atmosphere text-rose-600 rounded"> 🔥 Extreme</label>
                                <label class="flex items-center gap-1.5 cursor-pointer hover:text-rose-400 transition"><input type="checkbox" value="cozy" class="filter-atmosphere text-rose-600 rounded"> 🧸 Cozy</label>
                                <label class="flex items-center gap-1.5 cursor-pointer hover:text-rose-400 transition"><input type="checkbox" value="adventure" class="filter-atmosphere text-rose-600 rounded"> 🧭 Adventure</label>
                                <label class="flex items-center gap-1.5 cursor-pointer hover:text-rose-400 transition"><input type="checkbox" value="spontaneous" class="filter-atmosphere text-rose-600 rounded"> ⚡ Spontaneous</label>
                                <label class="flex items-center gap-1.5 cursor-pointer hover:text-rose-400 transition"><input type="checkbox" value="unusual" class="filter-atmosphere text-rose-600 rounded"> ✨ Unusual</label>
                                <label hidden class="filter-mode">
                                    <input id="all-atmosphere" type="checkbox" role="switch" aria-label="Match all selected atmosphere tags">
                                    Match all selected
                                </label>
                            </div>
                        </div>
                        <div class="border-t border-gray-700/50 my-3"></div>

                        <div>
                            <div class="flex justify-between items-center mb-2">
                                <h4 class="font-bold text-rose-500"><i class="fa-solid fa-heart"></i> Poses</h4>
                                <button class="text-xs text-gray-400 hover:text-rose-400 underline" onclick="clearFilters('filter-pose')">Clear</button>
                            </div>
                            <div class="grid grid-cols-2 gap-2 text-xs">
                                <label class="flex items-center gap-1.5 cursor-pointer hover:text-rose-400 transition"><input type="checkbox" value="missionary" class="filter-pose text-rose-600 rounded"> 🤸‍♂️ Missionary</label>
                                <label class="flex items-center gap-1.5 cursor-pointer hover:text-rose-400 transition"><input type="checkbox" value="cowgirl" class="filter-pose text-rose-600 rounded"> 🏇 Cowgirl</label>
                                <label class="flex items-center gap-1.5 cursor-pointer hover:text-rose-400 transition"><input type="checkbox" value="doggystyle" class="filter-pose text-rose-600 rounded"> 🐕 Doggy style</label>
                                <label class="flex items-center gap-1.5 cursor-pointer hover:text-rose-400 transition"><input type="checkbox" value="spooning" class="filter-pose text-rose-600 rounded"> 🥄 Spooning</label>
                                <label class="flex items-center gap-1.5 cursor-pointer hover:text-rose-400 transition"><input type="checkbox" value="standing" class="filter-pose text-rose-600 rounded"> 🚶‍♂️ Standing</label>
                                <label class="flex items-center gap-1.5 cursor-pointer hover:text-rose-400 transition"><input type="checkbox" value="face-to-face" class="filter-pose text-rose-600 rounded"> 🫂 Face-to-face</label>
                                <label class="flex items-center gap-1.5 cursor-pointer hover:text-rose-400 transition"><input type="checkbox" value="experiments" class="filter-pose text-rose-600 rounded"> 🧪 Experiments</label>
                                <label class="flex items-center gap-1.5 cursor-pointer hover:text-rose-400 transition"><input type="checkbox" value="toys" class="filter-pose text-rose-600 rounded"> 🪄 Toys</label>
                                <label hidden class="filter-mode">
                                    <input id="all-pose" type="checkbox" role="switch" aria-label="Match all selected poses">
                                    Match all selected
                                </label>
                            </div>
                        </div>
                        <div class="filters-actions mt-4 border-t border-gray-700/50 pt-4">
                            <button type="button" onclick="clearFilters()" class="w-full bg-gradient-to-r from-rose-600 to-pink-600 hover:from-rose-500 hover:to-pink-500 text-white font-bold py-2.5 px-4 rounded-xl shadow-lg shadow-rose-950/50 transition duration-150 active:scale-95">
                                Clear filters
                            </button>
                        </div>
                    `;

                    btn.onclick = () => {
                        const open = !panel.classList.toggle('hidden');
                        btn.classList.toggle('active', open);
                        btn.setAttribute('aria-expanded', String(open));
                    };

                    panel.querySelector('.filter-close').onclick = () => {
                        closeFilters();
                        btn.focus({ preventScroll: true });
                    };

                    panel.addEventListener('change', applyFilters);

                    return container;
                }
            });

            const LocateControl = L.Control.extend({
                options: { position: 'bottomright' },
                onAdd: function (map) {
                    const container = L.DomUtil.create('div', 'leaflet-bar leaflet-control custom-filter-control');
                    
                    const btn = L.DomUtil.create('button', 'custom-filter-button', container);
                    btn.type = 'button';
                    btn.innerHTML = '<i class="fa-solid fa-location-crosshairs text-lg"></i>';
                    btn.title = "Find my exact location";
                    btn.setAttribute('aria-label', btn.title);

                    L.DomEvent.disableClickPropagation(container);

                    btn.onclick = function (e) {
                        L.DomEvent.stopPropagation(e);
                        if (btn.disabled) return;
                        if (!navigator.geolocation) {
                            showToast('Geolocation is not supported.', 'error');
                            return;
                        }

                        btn.disabled = true;
                        btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin text-lg"></i>';
                        navigator.geolocation.getCurrentPosition(
                            (position) => {
                                btn.disabled = false;
                                btn.innerHTML = '<i class="fa-solid fa-location-crosshairs text-lg text-rose-500"></i>';
                                map.flyTo([position.coords.latitude, position.coords.longitude], 16, { duration: 1.5 });
                                showToast('Location found!', 'success');
                            },
                            (error) => {
                                btn.disabled = false;
                                btn.innerHTML = '<i class="fa-solid fa-location-crosshairs text-lg"></i>';
                                const message = error.code === 1 ? 'Location access denied.'
                                    : error.code === 3 ? 'Location request timed out.'
                                    : 'Location is unavailable.';
                                showToast(message, 'error');
                            },
                            { timeout: 12000 }
                        );
                    };

                    return container;
                }
            });
            map.addControl(new LocateControl());

            const viewedMarkers = new Set();
            const pendingMarkerViews = new Set();

            map.on('popupopen', async function(e) {
                closeFilters();
                const marker = e.popup._source;
                const data = marker && marker.options.markerData;
                if (!data || data.id == null || !supabaseClient) return;

                if (!Array.isArray(data.reactions)) {
    marker.options.detailsFailed = false;
    e.popup.update();

    try {
        if (!data.detailsRequest) {
            data.detailsRequest = supabaseClient
                .from('love_markers')
                .select('comment,user_id,views,reactions:marker_reactions(id,user_id,reaction)')
                .eq('id', data.id)
                .abortSignal(AbortSignal.timeout(12000))
                .single()
                .then(({ data: details, error }) => {
                    if (error) throw error;

                    Object.assign(data, details, {
                        reactions: details.reactions || []
                    });
                })
                .finally(() => {
                    delete data.detailsRequest;
                });
        }

        await data.detailsRequest;
    } catch (error) {
        marker.options.detailsFailed = true;
        console.warn('Could not load marker details', error);
        if (marker.isPopupOpen()) e.popup.update();
        return;
    }

    if (!marker.isPopupOpen()) return;
    e.popup.update();
}
                const markerId = String(data.id);
                const storageKey = 'lovemap:viewed:' + markerId;

                function updateCounter() {
                    const element = e.popup.getElement()
                        ?.querySelector('[id^="views-count-"]');

                    if (element) {
                        element.textContent = String(data.views ?? 0);
                    }
                }

                updateCounter();

                let alreadyViewed = viewedMarkers.has(markerId);

                try {
                    alreadyViewed = alreadyViewed
                        || sessionStorage.getItem(storageKey) === '1';
                } catch (err) {
                    console.warn('Session storage unavailable:', err);
                }

                if (alreadyViewed || pendingMarkerViews.has(markerId)) return;

                pendingMarkerViews.add(markerId);

                try {
                    const { error } = await supabaseClient.rpc(
                        'increment_marker_views',
                        { marker_id: data.id }
                    );

                    if (error) throw error;

                    viewedMarkers.add(markerId);

                    try {
                        sessionStorage.setItem(storageKey, '1');
                    } catch (err) {
                        console.warn('Session storage unavailable:', err);
                    }

                    const { data: savedMarker, error: readError } = await supabaseClient
                        .from('love_markers')
                        .select('views')
                        .eq('id', data.id)
                        .single();

                    if (readError) throw readError;

                    data.views = savedMarker.views ?? 0;
                    updateCounter();
                } catch (err) {
                    console.error('View counter error:', err);
                } finally {
                    pendingMarkerViews.delete(markerId);
                }
            });

            const HeatmapControl = L.Control.extend({
                options: { position: 'topleft' },
                onAdd: function (map) {
                    const container = L.DomUtil.create('div', 'leaflet-bar leaflet-control custom-filter-control mt-2');
                    
                    const btn = L.DomUtil.create('button', 'custom-filter-button', container);
                    btn.type = 'button';
                    btn.innerHTML = '<i class="fa-solid fa-fire text-lg"></i>';
                    btn.title = "Toggle Heatmap (Hot Spots)";
                    btn.setAttribute('aria-label', 'Heatmap');
                    btn.setAttribute('aria-pressed', 'false');

                    L.DomEvent.disableClickPropagation(container);

                    btn.onclick = function (e) {
                        L.DomEvent.stopPropagation(e);
                        toggleHeatmap(btn);
                    };

                    return container;
                }
            });
            map.addControl(new HeatmapControl());
            map.addControl(new FilterControl());
                map.on('resize', () => {
                map.eachLayer(layer => {
                    if (layer instanceof L.Popup && layer.options.className === 'custom-popup') {
                        map.panInside(layer.getLatLng(), { padding: [12, 12], animate: false });
                        layer.update();
                    }
                });
            });

            map.on('zoomend', () => {
                if (heatLayer && isHeatmapActive) {
                    const currentZoom = map.getZoom();
                    const isMobile = window.innerWidth <= 768;

                    if (isMobile) {
                        if (currentZoom >= 13) {
                            heatLayer.setOptions({
                                radius: 18,
                                blur: 8,
                                minOpacity: 0.65
                            });
                        } else {
                            heatLayer.setOptions({
                                radius: 22,
                                blur: 12,
                                minOpacity: 0.55
                            });
                        }
                    }
                }
            });
        }

        function toggleTheme() {
            isDarkTheme = !isDarkTheme;
            document.body.classList.toggle('light-theme', !isDarkTheme);

            const icon = document.getElementById('theme-toggle-icon');
            const text = document.getElementById('theme-toggle-text');

            if (isDarkTheme) {
                icon.className = "fa-solid fa-sun text-amber-400 text-sm";
                text.textContent = "Light Theme";
            } else {
                icon.className = "fa-solid fa-moon text-indigo-700 text-sm font-bold";
                text.textContent = "Dark Theme";
            }

            if (isSatellite) {
                const mapToggleBtn = document.querySelector('.map-type-toggle');

                if (mapToggleBtn) {
                    mapToggleBtn.style.backgroundImage = isDarkTheme
                        ? "url('https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/4/5/8')"
                        : "url('https://tile.openstreetmap.org/4/8/5.png')";
                }
            }
        }

        function toggleMapType(container, label) {
            isSatellite = !isSatellite;
            map.removeLayer(currentTileLayer);

            if (isSatellite) {
                currentTileLayer = esriHybridLayer;
                    const themeTile = isDarkTheme 
                        ? "url('https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/4/5/8')" 
                        : "url('https://tile.openstreetmap.org/4/8/5.png')";
                container.style.backgroundImage = themeTile;
                label.innerHTML = 'Map';
                container.title = "Switch to Street Map";
            } else {
                currentTileLayer = streetLayer;
                container.style.backgroundImage = "url('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/4/5/8')";
                label.innerHTML = 'Satellite';
                container.title = "Switch to Satellite";
            }
            
            map.addLayer(currentTileLayer);
            
            if (isHeatmapActive && heatLayer) {
                heatLayer.bringToFront?.();
            }
        }

        function closeFilters() {
            const panel = document.getElementById('map-filters');
            if (!panel || panel.classList.contains('hidden')) return false;
            panel.classList.add('hidden');
            const button = panel.parentElement.querySelector('.custom-filter-button');
            button.classList.remove('active');
            button.setAttribute('aria-expanded', 'false');
            return true;
        }

        function onMapClick(e) {
            if (closeFilters()) return;
                    const searchInput = document.querySelector(
            '.leaflet-control-geocoder-form input'
        );

        if (searchInput?.getAttribute('aria-expanded') === 'true') {
            searchInput.dispatchEvent(
                new KeyboardEvent('keydown', {
                    key: 'Escape',
                    bubbles: true
                })
            );

            searchInput.blur();
            return;
        }

            const openPalettes = Array.from(document.querySelectorAll('[id^="palette-"]')).filter(p => p.style.display !== 'none');
            if (openPalettes.length > 0) {
                openPalettes.forEach(p => p.style.display = 'none');
                return; 
            }

            const openPopup = document.querySelector('.leaflet-popup');
            if (openPopup) {
                map.closePopup();
                return;
            }

            if (isSavingMarker) return;

            const { lat, lng } = e.latlng;

            if (tempMarker) {
                map.removeLayer(tempMarker);
            }

            const heartIcon = L.divIcon({
                html: `<div class="text-rose-500 text-3xl filter drop-shadow-[0_2px_5px_rgba(0,0,0,0.5)]"><i class="fa-solid fa-heart-circle-plus"></i></div>`,
                className: 'custom-div-icon',
                iconSize: [30, 30],
                iconAnchor: [15, 30]
            });

            tempMarker = L.marker([lat, lng], { icon: heartIcon }).addTo(map);

            document.getElementById('form-lat').value = lat;
            document.getElementById('form-lon').value = map.wrapLatLng(e.latlng).lng;

            openAddPanel();
        }

        function openAddPanel() {
            const panel = document.getElementById('add-marker-panel');
            panel.inert = false;
            panel.classList.remove('translate-x-[120%]');
        }

        function closeAddPanel() {
            const panel = document.getElementById('add-marker-panel');
            const form = document.getElementById('marker-form');

            panel.inert = true;
            panel.classList.add('translate-x-[120%]');

            if (tempMarker) {
                map.removeLayer(tempMarker);
                tempMarker = null;
            }

            form.reset();
        }

        let lastLoadedId = null;
        let pageSize = 100;
let loadingMarkers = false;
let allMarkerPagesLoaded = false;
let linkedMarkerOpened = false;

let retryTimer = null;
let retryDelay = 3000;
let retryPending = false;

function resumeMarkerLoad() {
    if (retryPending && !document.hidden && navigator.onLine) {
        loadMarkers();
    }
}

window.addEventListener("online", resumeMarkerLoad);
document.addEventListener("visibilitychange", resumeMarkerLoad);

async function loadMarkers() {
    if (loadingMarkers || allMarkerPagesLoaded) return;

        clearTimeout(retryTimer);
    retryPending = false;
    let canRetry = false;

    const box = document.getElementById("map-load-status");
    const text = document.getElementById("map-load-text");
    const button = document.getElementById("map-load-more");

    loadingMarkers = true;
    button.hidden = true;
    button.onclick = loadMarkers;

    try {
        if (!supabaseClient || !markersGroup) {
            throw new Error("The map data connection is not ready");
        }

        while (true) {
            text.textContent = allMarkersData.length
                ? `Markers loaded: ${allMarkersData.length} · loading more…`
                : "Map ready · loading markers…";

            let query = supabaseClient
                .from("love_markers")
                .select("id,lat,lon,place_type,when_type,poses,comment,user_id,views,reactions:marker_reactions(id,user_id,reaction)")
                .order("id", { ascending: true })
                .limit(pageSize);

            if (lastLoadedId !== null) {
                query = query.gt("id", lastLoadedId);
            }

            const signal = AbortSignal.timeout(12000);
            let result;

            try {
                result = await query.abortSignal(signal);
            } catch (error) {
                canRetry = signal.aborted || error instanceof TypeError;
                throw error;
            }

            if (result.error) {
                const status = result.status;
                canRetry = signal.aborted || status === 0 || status === 408 ||
                    status === 429 || status >= 500;
                throw result.error;
            }

            retryDelay = 3000;
            const page = result.data || [];

            const known = new Set(allMarkersData.map(item => String(item.id)));
            for (const row of page) {
                if (!known.has(String(row.id))) allMarkersData.push(row);
            }

            applyFilters();

            const base = window.loveMapBase;
            if (!base.previewFinished) {
                base.previewFinished = true;
                base.map.removeLayer(base.preview);
            }

            if (page.length) lastLoadedId = page[page.length - 1].id;

            const target = new URLSearchParams(location.search).get("marker");
            if (target && !linkedMarkerOpened && markerInstances[target]) {
                linkedMarkerOpened = true;
                setTimeout(checkUrlForMarker, 0);
            }

            if (page.length < pageSize) {
                allMarkerPagesLoaded = true;
                box.hidden = true;
                break;
            }

            if (pageSize < 100) {
                pageSize = Math.min(pageSize * 2, 100);
            }
        }
    } catch (error) {
        console.warn("Marker loading paused", error);
        const count = allMarkersData.length;
        button.hidden = false;

        if (canRetry) {
            pageSize = 10;
            retryPending = true;
            const delay = retryDelay;
            retryDelay = Math.min(delay * 2, 30000);

            text.textContent =
                `Markers loaded: ${count}. Retrying in ${delay / 1000} seconds ` +
                `while this tab is open and you are online.`;

            retryTimer = setTimeout(resumeMarkerLoad, delay);
        } else {
            text.textContent =
                `Markers loaded: ${count}. Error: ${error.message || error}.`;
        }
    } finally {
        loadingMarkers = false;
    }
}

        function addMarkerToMap(data) {
            const centerMarker = createMarkerCopy(data, 0);
            const leftMarker = createMarkerCopy(data, -360);
            const rightMarker = createMarkerCopy(data, 360);
        
            centerMarker.worldCopies = [leftMarker, rightMarker];
            markerInstances[data.id] = centerMarker;
            markersGroup.addLayers([leftMarker, centerMarker, rightMarker]);
        }
        
        function createMarkerCopy(data, offset) {
            const lat = Number(data.lat);
            const longitude = map.wrapLatLng([lat, Number(data.lon)]).lng;
            const lon = longitude + offset;

        const labelsPlaces = {
        home: { icon: "🏡", text: "Home" },
        hotel: { icon: "🏨", text: "Hotel" },
        outdoor: { icon: "🌳", text: "Outdoor" },
        car: { icon: "🚗", text: "Car" },
        other: { icon: "📍", text: "Other" },
    };
    const labelsWhen = {
        day: { icon: "☀️", text: "At day" },
        night: { icon: "🌙", text: "At night" },
        sunset: { icon: "🌅", text: "At sunset" },
        dawn: { icon: "🌄", text: "At dawn" }
    };
    const labelsAtmosphere = {
        romantic: { icon: "❤️", text: "Romantic" },
        extreme: { icon: "🔥", text: "Extreme" },
        cozy: { icon: "🧸", text: "Cozy" },
        adventure: { icon: "🧭", text: "Adventure" },
        spontaneous: { icon: "⚡", text: "Spontaneous" },
        unusual: { icon: "✨", text: "Unusual" }
    };
    const labelsPoses = {
        missionary: { icon: "🤸‍♂️", text: "Missionary" },
        cowgirl: { icon: "🏇", text: "Cowgirl" },
        doggystyle: { icon: "🐕", text: "Doggy style" },
        spooning: { icon: "🥄", text: "Spooning" },
        standing: { icon: "🚶‍♂️", text: "Standing" },
        "face-to-face": { icon: "🫂", text: "Face-to-face" },
        experiments: { icon: "🧪", text: "Experiments" },
        toys: { icon: "🪄", text: "Toys" }
    };

    let iconColor = 'text-rose-500';
    let iconHTML = '<i class="fa-solid fa-heart"></i>';

    const safePlaceType = data.place_type?.toLowerCase() || 'other';
    const safeWhenType = typeof data.when_type === 'string'
    ? data.when_type.toLowerCase()
    : '';

   switch (safePlaceType) {
    case 'home':     iconColor = 'text-amber-500'; iconHTML = '<i class="fa-solid fa-house"></i>'; break;
    case 'hotel':    iconColor = 'text-indigo-400'; iconHTML = '<i class="fa-solid fa-hotel"></i>'; break;
    case 'outdoor':  iconColor = 'text-emerald-500'; iconHTML = '<i class="fa-solid fa-tree"></i>'; break;
    case 'car':      iconColor = 'text-blue-400'; iconHTML = '<i class="fa-solid fa-car-side"></i>'; break;
    case 'other':    iconColor = 'text-rose-600'; iconHTML = '<i class="fa-solid fa-location-dot"></i>'; break;
}

    const customIcon = L.divIcon({
        html: `<div class="${iconColor} text-3xl filter drop-shadow-[0_2px_5px_rgba(0,0,0,0.5)] transition hover:scale-125 duration-150">
                ${iconHTML}
               </div>`,
        className: 'custom-div-icon',
        iconSize: [30, 30],
        iconAnchor: [15, 30]
    });

    const marker = L.marker([lat, lon], { 
        icon: customIcon,
        markerData: data 
    });
    
    const atmosphereBadges = [];
    const posesBadges = [];
    
    if (data.poses && Array.isArray(data.poses)) {
        data.poses.forEach(rawTag => {
            const p = rawTag.toLowerCase();
            if (labelsAtmosphere[p]) {
                atmosphereBadges.push(`<span class="inline-flex items-center gap-1.5 bg-gray-800/80 px-2 py-1 rounded-md border border-gray-600/50">
                    <span class="text-base leading-none">${labelsAtmosphere[p].icon}</span>
                    <span class="text-xs text-gray-200 font-medium">${labelsAtmosphere[p].text}</span>
                </span>`);
            } else if (labelsPoses[p]) {
                posesBadges.push(`<span class="inline-flex items-center gap-1.5 bg-gray-800/80 px-2 py-1 rounded-md border border-gray-600/50">
                    <span class="text-base leading-none">${labelsPoses[p].icon}</span>
                    <span class="text-xs text-gray-200 font-medium">${labelsPoses[p].text}</span>
                </span>`);
            }
        });
    }

    const placeObj = Object.hasOwn(labelsPlaces, safePlaceType)
    ? labelsPlaces[safePlaceType]
    : { icon: "📍", text: "Other" };

    const whenObj = Object.hasOwn(labelsWhen, safeWhenType)
    ? labelsWhen[safeWhenType]
    : null;

    let tagsHTML = '';
    
    if (atmosphereBadges.length > 0) {
        tagsHTML += `
            <div class="mb-2">
                <span class="text-[8px] text-gray-400 uppercase tracking-wider block mb-1.5">Atmosphere:</span>
                <div class="flex flex-wrap gap-1.5">${atmosphereBadges.join(' ')}</div>
            </div>`;
    }
    
    if (posesBadges.length > 0) {
        tagsHTML += `
            <div class="mb-2">
                <span class="text-[8px] text-gray-400 uppercase tracking-wider block mb-1.5">Poses / Details:</span>
                <div class="flex flex-wrap gap-1.5">${posesBadges.join(' ')}</div>
            </div>`;
    }

    function renderPopup() {
        const size = map.getSize();
        const top = size.x <= 380 ? 72 : 12;
        const preferred = size.x <= 640
            ? Math.min(420, Math.floor(window.innerHeight * 0.55))
            : window.innerHeight - 180;

        const options = marker.getPopup().options;
        options.maxHeight = Math.max(80, Math.min(preferred, size.y - top - 68));
        options.autoPanPaddingTopLeft = [12, top];
    if (!Array.isArray(data.reactions)) {
        return marker.options.detailsFailed
            ? 'Could not load this memory. Close it and open it again to retry.'
            : 'Loading memory…';
    }

    const isMyMarker = data.user_id && data.user_id === myUserId;

    const shareBtnHTML = `<button onclick="event.stopPropagation(); shareMarker('${data.id}')" class="text-gray-400 hover:text-blue-400 transition bg-gray-800/80 px-2 py-1 rounded-md border border-gray-600/50 flex-shrink-0" title="Copy link to this memory"><i class="fa-solid fa-share-nodes"></i></button>`;

    const reportBtnHTML = `<button onclick="event.stopPropagation(); reportMarker('${data.id}')" class="text-gray-400 hover:text-amber-500 transition bg-gray-800/80 px-2 py-1 rounded-md border border-gray-600/50 flex-shrink-0" title="Report forbidden content"><i class="fa-solid fa-flag"></i></button>`;

    const deleteBtnHTML = isMyMarker 
        ? `<button onclick="event.stopPropagation(); deleteMarker('${data.id}')" class="text-gray-400 hover:text-rose-500 transition bg-gray-800/80 px-2 py-1 rounded-md border border-gray-600/50 flex-shrink-0" title="Delete my memory"><i class="fa-solid fa-trash-can"></i></button>`
        : '';

    const popupContent = `
        <div class="p-2 sm:p-3 custom-popup memory-popup-content">
            <div class="flex items-center justify-between gap-2 border-b border-gray-700 pb-2 mb-3 pr-2">
                <span title="${placeObj.text}" class="cursor-help font-bold text-rose-400 text-base flex items-center gap-1.5 truncate">
                    ${placeObj.icon} <span class="text-sm font-medium text-gray-200 truncate">${placeObj.text}</span>
                </span>
                <div class="flex items-center gap-1.5">
                    ${shareBtnHTML}
                    ${reportBtnHTML}
                    ${deleteBtnHTML}
                </div>
            </div>
        
            ${whenObj ? `
            <div class="mb-2">
                <span class="text-[10px] text-gray-400 uppercase tracking-wider block mb-1.5">Time of Day:</span>
                <div class="flex flex-wrap gap-1.5">
                    <span class="inline-flex items-center gap-1.5 bg-gray-800/80 px-2 py-1 rounded-md border border-gray-600/50">
                        <span class="text-base leading-none">${whenObj.icon}</span>
                        <span class="text-xs text-gray-200 font-medium">${whenObj.text}</span>
                    </span>
                </div>
            </div>
        ` : ''}

            ${tagsHTML}
            
            ${data.comment ? `<div class="mt-3 text-sm text-gray-300 italic border-t border-gray-700/50 pt-2 break-words">"${escapeHTML(data.comment)}"</div>` : ''}
    
        <div class="mt-2 pt-2 border-t border-gray-700/50">
            <div id="reactions-container-${data.id}" class="relative flex flex-wrap items-center gap-1.5 justify-start">
                ${generateReactionsHTML(data.id, data.reactions || [])}
            </div>
            
            <div class="flex justify-end items-center gap-1.5 mt-2 text-[11px] text-gray-500">
                <span id="views-count-${data.id}">${data.views || 0}</span>
                <i class="fa-regular fa-eye"></i>
            </div>

        </div>
    </div>
    `;

    return popupContent;
}

marker.bindPopup(renderPopup, {
    className: 'custom-popup',
    minWidth: 180,
    maxWidth: 380,
    autoPan: true,
    autoPanPadding: [12, 12]
});

    return marker;
}

        let isSavingMarker = false;

        async function saveMarker(e) {
            e.preventDefault();

            if (isSavingMarker) return;

            const button = document.querySelector(
                '#marker-form button[type="submit"]'
            );

            isSavingMarker = true;

            if (button) {
                button.disabled = true;
                button.setAttribute('aria-busy', 'true');
            }

            try {
                await saveMarkerData();
            } finally {
                isSavingMarker = false;

                if (button) {
                    button.disabled = false;
                    button.removeAttribute('aria-busy');
                }
            }
        }

        async function saveMarkerData() {

            const honeypot = document.getElementById('website_url').value;
            if (honeypot) {
                console.log("Bot detected!");
                return;
            }

            const now = Date.now();
            if (now - lastSubmitTime < 15000) {
                showToast('Please wait 15 seconds before adding a new marker.', 'error');
                return;
            }

            if (!supabaseClient) {
                    showToast('The map is still connecting. Please try again shortly.', 'error');
                    return;
                }
                
                let markerUserId;
                
                try {
                    const { data, error } = await supabaseClient.auth.getUser();
                    if (error) throw error;
                    if (!data.user) throw new Error('No active user session');
                
                    markerUserId = data.user.id;
                    myUserId = markerUserId;
                } catch (err) {
                    console.error('LoveMap: session check before saving failed', err);
                    showToast('Could not verify your session. Refresh the page and try again.', 'error');
                    return;
                }       

            let lat = parseFloat(document.getElementById('form-lat').value);
            let lon = parseFloat(document.getElementById('form-lon').value);
            const place_type = document.getElementById('form-place-type').value;
            const when_type = document.getElementById('form-when-type').value;
            const comment = document.getElementById('form-comment').value;
            
            const fuzzed = (place_type === 'home');
            if (fuzzed) {
                const distanceMeters = 100 + Math.random() * 50; 
                const earthRadius = 6378137; 
                const angle = Math.random() * 2 * Math.PI; 
                
                const deltaLat = (distanceMeters * Math.cos(angle)) / earthRadius * (180 / Math.PI);
                const deltaLon = (distanceMeters * Math.sin(angle)) / (earthRadius * Math.cos(lat * Math.PI / 180)) * (180 / Math.PI);

                lat += deltaLat;
                lon += deltaLon;
            }

            const poses = [];
            document.querySelectorAll('.pose-checkbox:checked').forEach(cb => {
                poses.push(cb.value);
            });

            const newMarker = {
                lat,
                lon,
                place_type,
                poses,
                when_type,
                comment: comment || null,
                fuzzed,
                user_id: markerUserId
            };

            try {
                const { data, error } = await supabaseClient
                    .from('love_markers')
                    .insert([newMarker])
                    .select()
                    .single();

                if (error) throw error;

                lastSubmitTime = Date.now(); 

        showToast('Successfully saved to the map!', 'success');
        
        const markerToRender = data || { ...newMarker, created_at: new Date().toISOString() };
        
        markerToRender.reactions = []; 
        
        allMarkersData.push(markerToRender);
        applyFilters();

                closeAddPanel();
            } catch (err) {
                if (err?.code === 'LM015') {
                    showToast(
                        'Please wait 15 seconds before adding a new marker.',
                        'error'
                    );
                    return;
                }

                console.error('Supabase send error:', err);

                showToast(
                    'Failed to save the memory. Please try again.',
                    'error'
                );
            }
        }
                       
        function showToast(message, type = 'success') {
            const container = document.getElementById('toast-container');
            const toast = document.createElement('div');
            
            const bgColor = type === 'success' ? 'bg-emerald-900/90 border-emerald-500' : 'bg-rose-900/90 border-rose-500';
            const icon = type === 'success' ? 'fa-circle-check text-emerald-400' : 'fa-circle-exclamation text-rose-400';

            toast.className = `flex items-center gap-3 px-4 py-3 rounded-xl border ${bgColor} text-white text-sm shadow-xl transition-all duration-300 transform translate-y-2 opacity-0 pointer-events-none`;
            const iconElement = document.createElement('i');
            iconElement.className = `fa-solid ${icon} text-lg`;

            const messageElement = document.createElement('span');
            messageElement.textContent = String(message ?? '');

            toast.append(iconElement, messageElement);

            container.appendChild(toast);

            setTimeout(() => {
                toast.classList.remove('translate-y-2', 'opacity-0');
            }, 10);

            setTimeout(() => {
                toast.classList.add('opacity-0', 'translate-y-[-10px]');
                setTimeout(() => {
                    toast.remove();
                }, 300);
            }, 4000);
        }
const placeTypeSelect = document.getElementById('form-place-type');
const homeWarning = document.getElementById('home-warning');

function toggleHomeWarning() {
    if (placeTypeSelect.value === 'home') {
        homeWarning.classList.remove('hidden');
        homeWarning.classList.add('flex');
    } else {
        homeWarning.classList.remove('flex');
        homeWarning.classList.add('hidden');
    }
}

placeTypeSelect.addEventListener('change', toggleHomeWarning);

document.getElementById('marker-form').addEventListener('reset', () => {
    setTimeout(toggleHomeWarning, 10);
});
        function getTagMode(id, selected) {
            const box = document.getElementById(id);
            box.parentElement.hidden = selected.length < 2;
            if (selected.length < 2) box.checked = false;
            return box.checked ? 'every' : 'some';
        }
        function applyFilters() {
            const visibleIds = new Set();

            const selectedPlaces = Array.from(document.querySelectorAll('.filter-place:checked')).map(cb => cb.value);
            const selectedWhen = Array.from(document.querySelectorAll('.filter-when:checked')).map(cb => cb.value);
            const selectedAtmosphere = Array.from(document.querySelectorAll('.filter-atmosphere:checked')).map(cb => cb.value);
            const selectedPoses = Array.from(document.querySelectorAll('.filter-pose:checked')).map(cb => cb.value);
            const atmosphereMode = getTagMode('all-atmosphere', selectedAtmosphere);
            const poseMode = getTagMode('all-pose', selectedPoses);

            allMarkersData.forEach(data => {
                
                const place = data.place_type?.toLowerCase() || 'other';
                const when = data.when_type ? data.when_type.toLowerCase() : '';
                const markerTags = (data.poses || []).map(p => p.toLowerCase());

                const matchPlace = selectedPlaces.length === 0 || selectedPlaces.includes(place);
                const matchWhen = selectedWhen.length === 0 || selectedWhen.includes(when);
                const matchAtmosphere = selectedAtmosphere.length === 0 || selectedAtmosphere[atmosphereMode](tag => markerTags.includes(tag));
                const matchPose = selectedPoses.length === 0 || selectedPoses[poseMode](tag => markerTags.includes(tag));

                        if (matchPlace && matchWhen && matchAtmosphere && matchPose) {
            visibleIds.add(String(data.id));

            if (!markerInstances[data.id]) {
                addMarkerToMap(data);
            }
        }
    });

    for (const [id, marker] of Object.entries(markerInstances)) {
            if (!visibleIds.has(id)) {
                markersGroup.removeLayers([marker, ...marker.worldCopies]);
                delete markerInstances[id];
            }
        }

        if (isHeatmapActive && heatLayer) {
            const { points, max } = getHeatData();

            heatLayer.setOptions({ max });
            heatLayer.setLatLngs(points);
        }
    }

        function clearFilters(className) {
            const selector = className
                ? '.' + className
                : '.filter-place, .filter-when, .filter-atmosphere, .filter-pose';

            document.querySelectorAll(selector).forEach(cb => cb.checked = false);
            applyFilters();
        }
        function getHeatData() {
            const markers = Object.values(markerInstances);

            const points = markers.flatMap(marker => {
                const { lat, lng } = marker.getLatLng();

                return [
                    [lat, lng - 360, 1],
                    [lat, lng, 1],
                    [lat, lng + 360, 1]
                ];
            });

            return {
                points,
                max: Math.max(3, Math.floor(markers.length / 15))
            };
        }
        function toggleHeatmap(btn) {
            if (!isHeatmapActive && typeof L.heatLayer !== 'function') {
                showToast('Heatmap is unavailable. Please reload the page.', 'error');
                return;
            }

            isHeatmapActive = !isHeatmapActive;
            btn.setAttribute('aria-pressed', String(isHeatmapActive));

            if (isHeatmapActive) {
                btn.classList.add('active');
                btn.innerHTML = '<i class="fa-solid fa-fire-flame-curved text-lg text-rose-500"></i>';
                
                if (map.hasLayer(markersGroup)) {
                    map.removeLayer(markersGroup);
                }

                const {
                    points: heatPoints,
                    max: dynamicMax
                } = getHeatData();

                const isMobile = window.innerWidth <= 768;

                heatLayer = L.heatLayer(heatPoints, {
                    radius: isMobile ? 22 : 30,       
                    blur: isMobile ? 12 : 20,       
                    
                    maxZoom: isMobile ? 15 : 10,    
                    max: dynamicMax,
                    
                    minOpacity: isMobile ? 0.55 : 0.4,         
                    
                    gradient: {
                        0.2: '#3b82f6',     
                        0.5: '#a855f7',     
                        0.8: '#f43f5e',     
                        1.0: '#e11d48'      
                    }
                }).addTo(map);

                showToast('Heatmap activated: Showing hot spots!', 'success');
            } else {
                btn.classList.remove('active');
                btn.innerHTML = '<i class="fa-solid fa-fire text-lg"></i>';
                
                if (heatLayer) {
                    if (heatLayer._frame != null) {
                        L.Util.cancelAnimFrame(heatLayer._frame);
                        heatLayer._frame = null;
                    }

                    map.removeLayer(heatLayer);
                    heatLayer = null;
                }
                
                map.addLayer(markersGroup);
                applyFilters();
                
                showToast('Switched to normal map mode.', 'success');
            }
        }
        
        function openModal(modalId) {
            const modal = document.getElementById(modalId);
            const content = modal.querySelector('.modal-content');

            clearTimeout(modal.transitionTimer);

            modal.classList.remove('hidden');
            modal.classList.add('flex');

            modal.transitionTimer = setTimeout(() => {
                modal.classList.remove('opacity-0');
                content.classList.remove('scale-95');
                content.classList.add('scale-100');
            }, 10);
        }

        function closeModal(modalId) {
            const modal = document.getElementById(modalId);
            const content = modal.querySelector('.modal-content');

            clearTimeout(modal.transitionTimer);

            modal.classList.add('opacity-0');
            content.classList.remove('scale-100');
            content.classList.add('scale-95');

            modal.transitionTimer = setTimeout(() => {
                modal.classList.remove('flex');
                modal.classList.add('hidden');
            }, 300);
        }
        
                const modalIds = ['about-modal', 'feedback-modal', 'privacy-modal', 'report-modal'];

                for (const id of modalIds) {
                    const modal = document.getElementById(id);
                    let startedOnBackdrop = false;

                    modal.addEventListener('pointerdown', event => {
                        startedOnBackdrop = event.target === modal;
                    });

                    modal.addEventListener('click', event => {
                        if (startedOnBackdrop && event.target === modal) {
                            closeModal(id);
                        }
                        startedOnBackdrop = false;
                    });
                }

        function openPrivacyModal() { openModal('privacy-modal'); }
        function closePrivacyModal() { closeModal('privacy-modal'); }

        function reportMarker(markerId) {
            const field = document.getElementById('report-marker-id');
            const id = String(markerId);

            if (field.value !== id) {
                document.getElementById('report-text').value = '';
                field.value = id;
            }

            openModal('report-modal');
        }

        async function submitMessage(event, type) {
            event.preventDefault();

            const btn = document.getElementById(type + '-submit-btn');
            if (btn.disabled) return;

            const textarea = document.getElementById(type + '-text');
            const original = textarea.value;
            const text = original.trim();
            const isReport = type === 'report';
            const markerField = document.getElementById('report-marker-id');
            const markerId = markerField.value;
            const bot = document.getElementById('bot-field');
            const modalId = type + '-modal';

            if (!isReport && bot.value) {
                bot.value = '';
                textarea.value = '';
                closeModal(modalId);
                showToast('Thank you! Your feedback has been sent.', 'success');
                return;
            }

            if (isReport && (!markerId || !text)) {
                showToast('Please enter a reason.', 'error');
                return;
            }

            if (!isReport && text.length < 5) {
                showToast('Please enter at least 5 characters.', 'error');
                return;
            }

            const label = btn.innerHTML;
            btn.disabled = true;
            btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Sending...';

            try {
                const { error } = isReport
                    ? await supabaseClient.from('marker_reports').insert([{
                        marker_id: markerId, reason: text, reported_by: myUserId
                    }])
                    : await supabaseClient.from('feedback').insert([{ message: text }]);

                if (error) throw error;

                showToast(isReport
                    ? 'Report sent successfully. Thank you for keeping the map safe!'
                    : 'Thank you! Your feedback has been sent.', 'success');

                if (isReport && markerField.value !== markerId) return;
                if (textarea.value !== original) return;

                textarea.value = '';
                const modal = document.getElementById(modalId);
                if (modal.classList.contains('opacity-0')) return;

                closeModal(modalId);
                if (isReport) map.closePopup();
            } catch (error) {
                console.error('Submission failed:', error);
                showToast('Failed to send ' + type + '. Please try again.', 'error');
            } finally {
                btn.innerHTML = label;
                btn.disabled = false;
            }
        }

        async function deleteMarker(markerId) {
            if (!confirm('Are you sure you want to delete this memory?')) return;

            try {
                const { data, error } = await supabaseClient
                    .from('love_markers')
                    .delete()
                    .eq('id', markerId)
                    .eq('user_id', myUserId)
                    .select('id');

                if (error) throw error;

                if (!data || data.length === 0) {
                    showToast('Memory not found or already deleted.', 'error');
                    return;
                }

                showToast('Memory deleted successfully!', 'success');
                
                allMarkersData = allMarkersData.filter(m => String(m.id) !== String(markerId));
                
                map.closePopup();

                applyFilters();
                
            } catch (err) {
                console.error("Delete error:", err);
                showToast('Failed to delete memory.', 'error');
            }
        }

        const AVAILABLE_REACTIONS = ['🔥', '❤️', '😏', '💦', '👀', '😈', '🍑', '🍆', '✨', '💋', '🍾', '🙈', '🎉', '🥰', '💔'];
        let isReacting = false;

        function toggleReactionPalette(event, markerId) {
            if (event) {
                event.preventDefault();
                event.stopPropagation();
            }
            
            const palette = document.getElementById(`palette-${markerId}`);
            
            document.querySelectorAll('[id^="palette-"]').forEach(el => {
                if (el.id !== `palette-${markerId}`) el.style.display = 'none';
            });

            if (palette) {
                const isHidden = palette.style.display === 'none';
                palette.style.display = isHidden ? 'flex' : 'none';

                if (isHidden) {
                    const content = palette.closest('.leaflet-popup-scrolled');

                    if (content) {
                        const top = palette.getBoundingClientRect().top;
                        const limit = content.getBoundingClientRect().top + 40;

                        if (top < limit) {
                            content.scrollTop -= limit - top;
                        }
                    }
                }
            }
        }

        function generateReactionsHTML(markerId, reactionsArray) {
            let activeHtml = '';
            let paletteHtml = '';
            
            const counts = new Map();
            let myReaction = null;

            for (const item of reactionsArray) {
                counts.set(item.reaction, (counts.get(item.reaction) || 0) + 1);
                if (item.user_id === myUserId) myReaction = item.reaction;
            }

            AVAILABLE_REACTIONS.forEach(emoji => {
                const count = counts.get(emoji) || 0;
                const isActiveClass = myReaction === emoji ? 'active' : '';
                
                if (count > 0) {
                    activeHtml += `
                        <button type="button"
                            onclick="toggleReaction(event, '${markerId}', '${emoji}')" 
                            class="reaction-btn ${isActiveClass} reaction-btn-${markerId}"
                            title="React with ${emoji}">
                            <span>${emoji}</span> <span class="font-bold">${count}</span>
                        </button>
                    `;
                }
                
                paletteHtml += `
                    <button type="button"
                        onclick="toggleReaction(event, '${markerId}', '${emoji}')" 
                        class="text-lg hover:scale-110 transition-transform duration-150 p-1.5 flex items-center justify-center bg-gray-800 rounded-lg border border-gray-700 hover:border-rose-500 focus:outline-none">
                        ${emoji}
                    </button>
                `;
            });
            
                const addBtnHtml = `
                    <div class="inline-block reaction-wrapper">
                        
                        <button type="button" onclick="toggleReactionPalette(event, '${markerId}')" 
                            class="reaction-btn border-dashed border-gray-500 hover:border-gray-400 text-gray-400 hover:text-white" title="Add reaction">
                            <i class="fa-regular fa-face-smile"></i><span class="text-xs ml-1">+</span>
                        </button>
                        
                        <div id="palette-${markerId}" style="display: none;" class="reaction-palette absolute bottom-full mb-2 p-2 bg-gray-900 rounded-xl border border-gray-700 shadow-2xl z-50">
                            <div class="reaction-palette-grid">
                                ${paletteHtml}
                            </div>
                        </div>
                        
                    </div>
                `;
            return activeHtml + addBtnHtml;
        }

        async function toggleReaction(event, markerId, emoji) {
            if (event) {
                event.preventDefault();
                event.stopPropagation();
            }
            if (isReacting) return;
            if (!supabaseClient || !myUserId) {
                showToast('No active session. Reload the page to react.', 'error');
                return;
            }

            isReacting = true;
            
            const buttons = document.querySelectorAll(`.reaction-btn-${markerId}`);
            buttons.forEach(btn => btn.disabled = true);

            try {
                const marker = allMarkersData.find(m => String(m.id) === String(markerId));
                if (!marker) throw new Error("Marker not found in local data");

                if (!marker.reactions) {
                    marker.reactions = [];
                }

                const existingReaction = marker.reactions.find(r => r.user_id === myUserId);

                if (existingReaction) {
                    if (existingReaction.reaction === emoji) {
                        const { error } = await supabaseClient
                            .from('marker_reactions')
                            .delete()
                            .eq('id', existingReaction.id)
                            .select('id')
                            .single();
                        
                        if (error) throw error;
                        
                        marker.reactions = marker.reactions.filter(r => r.id !== existingReaction.id);
                    } else {
                        const { error } = await supabaseClient
                            .from('marker_reactions')
                            .update({ reaction: emoji })
                            .eq('id', existingReaction.id)
                            .select('id')
                            .single();

                        if (error) throw error;

                        existingReaction.reaction = emoji;
                    }
                } else {
                    const { data, error } = await supabaseClient
                        .from('marker_reactions')
                        .insert([{ marker_id: markerId, user_id: myUserId, reaction: emoji }])
                        .select()
                        .single();

                    if (error) throw error;
                    
                    marker.reactions.push(data);
                }

                const container = document.getElementById(`reactions-container-${markerId}`);

                if (container) {
                    container.innerHTML = generateReactionsHTML(
                        markerId,
                        marker.reactions
                    );
                }

            } catch (err) {
                console.error("Reaction error:", err);
                showToast('Failed to update reaction.', 'error');
            } finally {
                isReacting = false;
                const buttons = document.querySelectorAll(`.reaction-btn-${markerId}`);
                buttons.forEach(btn => btn.disabled = false);
            }
        }

        function checkUrlForMarker() {
            const urlParams = new URLSearchParams(window.location.search);
            const targetId = urlParams.get('marker');

            if (targetId && markerInstances[targetId]) {
                const targetMarker = markerInstances[targetId];
                
                markersGroup.zoomToShowLayer(targetMarker, function () {
                    targetMarker.openPopup();
                });
            }
        }

        async function shareMarker(markerId) {
            const url = new URL(location.pathname, location.origin);
            url.searchParams.set('marker', markerId);

            try {
                await navigator.clipboard.writeText(url.href);
                showToast('Link copied to clipboard!', 'success');
            } catch {
                window.prompt('Copy this link:', url.href);
            }
        }
        document.addEventListener('click', function(event) {
            if (event.target.closest('.leaflet-container') && !event.target.closest('.leaflet-popup')) {
                return;
            }

            const allPalettes = document.querySelectorAll('[id^="palette-"]');
            
            allPalettes.forEach(palette => {
                if (palette.style.display !== 'none') {
                    const wrapper = palette.closest('.reaction-wrapper');
                    
                    if (wrapper && !wrapper.contains(event.target)) {
                        palette.style.display = 'none';
                    }
                }
            });
        });