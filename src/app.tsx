import { useEffect } from 'react';
import { Routes, Route } from 'react-router-dom';
import { Layout } from '@/components/Layout';
import { AppProvider } from '@/state/AppProvider';
import HomePage from '@/pages/HomePage/HomePage';
import ShopPage from '@/pages/ShopPage/ShopPage';
import AuctionPage from '@/pages/AuctionPage/AuctionPage';
import NewAuctionPage from '@/pages/NewAuctionPage/NewAuctionPage';
import AuctionDetailPage from '@/pages/AuctionDetailPage/AuctionDetailPage';
import NewTradePage from '@/pages/NewTradePage/NewTradePage';
import TradeDetailPage from '@/pages/TradeDetailPage/TradeDetailPage';
import EditTradePage from '@/pages/EditTradePage/EditTradePage';
import MyOrdersPage from '@/pages/MyOrdersPage/MyOrdersPage';
import OrderDetailPage from '@/pages/OrderDetailPage/OrderDetailPage';
import MailboxPage from '@/pages/MailboxPage/MailboxPage';
import ProfilePage from '@/pages/ProfilePage/ProfilePage';
import LoginPage from '@/pages/LoginPage/LoginPage';
import PublicRulesPage from '@/pages/PublicRulesPage/PublicRulesPage';
import NotFoundPage from '@/pages/NotFoundPage/NotFoundPage';

function AdminRedirect() {
  const adminUrl = `http://${window.location.hostname}:28888/`;
  useEffect(() => { window.location.replace(adminUrl); }, [adminUrl]);
  return <p>正在打开独立管理后台……<a href={adminUrl}>点击进入</a></p>;
}

export default function App() {
  return (
    <AppProvider>
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route element={<Layout />}>
          <Route index element={<HomePage />} />
          <Route path="/shop" element={<ShopPage />} />
          <Route path="/auction" element={<AuctionPage />} />
          <Route path="/auction/create" element={<NewAuctionPage />} />
          <Route path="/auction/:id" element={<AuctionDetailPage />} />
          <Route path="/trade/new" element={<NewTradePage />} />
          <Route path="/trade/:id/edit" element={<EditTradePage />} />
          <Route path="/trade/:id" element={<TradeDetailPage />} />
          <Route path="/my-orders" element={<MyOrdersPage />} />
          {/* 我的交易与我的拍卖已并入「我的订单」标签页；保留旧路径跳转到聚合页（#15） */}
          <Route path="/my-trades" element={<MyOrdersPage />} />
          <Route path="/my-auctions" element={<MyOrdersPage />} />
          <Route path="/order/:id" element={<OrderDetailPage />} />
          <Route path="/mailbox" element={<MailboxPage />} />
          <Route path="/profile" element={<ProfilePage />} />
          <Route path="/public-rules" element={<PublicRulesPage />} />
          <Route path="/admin" element={<AdminRedirect />} />
          <Route path="*" element={<NotFoundPage />} />
        </Route>
      </Routes>
    </AppProvider>
  );
}
