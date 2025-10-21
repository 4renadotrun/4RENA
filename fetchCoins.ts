import fetch from 'node-fetch';

interface Coin {
    name: string;
    ticker: string;
    mint: string;
    numHolders: number;
    marketCap: number;
    volume: number;
    currentMarketPrice: number;
    sniperCount: number;
    allTimeHighMarketCap: number;
    twitter: string | null;
    telegram: string | null;
    website: string | null;
    twitterReuseCount: number;
    devHoldingsPercentage: number;
    buyTransactions: number;
    sellTransactions: number;
    transactions: number;
    sniperOwnedPercentage: number;
    topHoldersPercentage: number;
}

export async function fetchCoins() {
    try {
        const response = await fetch('https://advanced-api-v2.pump.fun/coins/graduated?sortBy=creationTime');
        const data = await response.json();
        const coins: Coin[] = data.coins.map(({ name, ticker, coinMint, numHolders, marketCap, volume, currentMarketPrice, sniperCount, allTimeHighMarketCap, twitter, telegram, website, twitterReuseCount, devHoldingsPercentage, buyTransactions, sellTransactions, transactions, sniperOwnedPercentage, topHoldersPercentage }) => ({
            name,
            ticker,
            mint: coinMint,
            numHolders,
            marketCap,
            volume,
            currentMarketPrice,
            sniperCount,
            allTimeHighMarketCap,
            twitter,
            telegram,
            website,
            twitterReuseCount,
            devHoldingsPercentage,
            buyTransactions,
            sellTransactions,
            transactions,
            sniperOwnedPercentage,
            topHoldersPercentage
        }));
        const topCoins = coins.sort((a, b) => b.marketCap - a.marketCap).slice(0, 5);
        return topCoins;
    } catch (error) {
        console.error('Error fetching coins:', error);
    }
}

export async function fetchCoin(mint: string) {
    try {
        const response = await fetch(`https://frontend-api-v3.pump.fun/coins/${mint}`);
        if (!response.ok) {
            throw new Error('Network response was not ok');
        }
        const coinData = await response.json();
        return coinData;
    } catch (error) {
        console.error('Error fetching coin:', error);
    }
}

// const coin = await fetchCoins();
// console.log(coin);