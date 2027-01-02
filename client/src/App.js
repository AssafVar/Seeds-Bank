import React from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import HomePage from './pages/homePage/HomePage';
import AccountPage from './pages/account/AccountPage';
import AboutPage from './pages/about/AboutPage';
import AuthPage from './pages/auth/AuthPage';
import NewsPage from './pages/news/NewsPage';
import UserProjectsPage from './pages/projects/UserProjectsPage';
import ProjectItem from './components/projects/ProjectItem';
import FieldsPage from './pages/projects/FieldsPage';
import ScorePlantsPage from './pages/projects/ScorePlantsPage';
import SelectPlantsPage from './pages/projects/SelectPlantsPage';
import AiPopulationPage from './pages/projects/AiPopulationPage';
import AiGroupsPage from './pages/projects/AiGroupsPage';
import FieldPage from './pages/projects/FieldPage';
import AdminOverviewPage from './pages/admin/AdminOverviewPage';
import AdminSectionPage from './pages/admin/AdminSectionPage';
import ClimatePage from './pages/climate/ClimatePage';
import AppHomePage from './pages/app/AppHomePage';
import FieldsIndexPage from './pages/app/FieldsIndexPage';
import NotFoundPage from './pages/notFound/NotFoundPage';
import AppShell from './shell/AppShell';
import PublicLayout from './shell/PublicLayout';
import { RequireAdmin, RequireAuth, SignedOutOnly } from './routes/guards';
import LegacyProjectRedirect from './routes/LegacyProjectRedirect';
import ProjectLayout from './routes/ProjectLayout';
import TraitsSection from './components/traits/TraitsSection';
import InventorySection from './components/inventory/InventorySection';
import HarvestDayPage from './pages/projects/HarvestDayPage';

function App() {
  return (
    <Routes>
      {/* Old URLs. Outside RequireAuth on purpose: they only redirect, and the
          /app target is guarded. Targets are fixed strings. */}
      <Route path='/projects' element={<Navigate to='/app/projects' replace/>}/>
      <Route path='/projects/:projectId' element={<LegacyProjectRedirect/>}/>
      <Route path='/projects/:projectId/fields' element={<LegacyProjectRedirect section='fields'/>}/>
      <Route path='/account' element={<Navigate to='/app/account' replace/>}/>
      <Route path='/admin' element={<Navigate to='/app/admin' replace/>}/>
      <Route path='/functionality' element={<Navigate to='/about' replace/>}/>

      <Route element={<PublicLayout/>}>
        <Route element={<SignedOutOnly/>}>
          <Route index element={<HomePage/>}/>
          <Route path='/signin' element={<AuthPage mode='signin'/>}/>
          <Route path='/signup' element={<AuthPage mode='signup'/>}/>
        </Route>
        <Route path='/welcome' element={<HomePage/>}/>
        <Route path='/about' element={<AboutPage/>}/>
        <Route path='/climate' element={<ClimatePage/>}/>
        <Route path='/news' element={<NewsPage/>}/>
        <Route path='*' element={<NotFoundPage/>}/>
      </Route>

      <Route path='/app' element={<RequireAuth/>}>
        <Route element={<AppShell/>}>
          <Route index element={<AppHomePage/>}/>
          <Route path='projects' element={<UserProjectsPage/>}/>
          <Route path='projects/:projectId' element={<ProjectLayout/>}>
            <Route index element={<Navigate to='lines' replace/>}/>
            <Route path='lines' element={<ProjectItem section='lines'/>}/>
            <Route path='fields' element={<FieldsPage/>}/>
            <Route path='varieties' element={<ProjectItem section='varieties'/>}/>
            <Route path='traits' element={<TraitsSection/>}/>
            <Route path='inventory' element={<InventorySection/>}/>
            <Route path='inventory/harvest-day' element={<HarvestDayPage/>}/>
          </Route>
          {/* A field notebook has its own header, so it sits beside ProjectLayout, not in it. */}
          <Route path='projects/:projectId/fields/:fieldId' element={<FieldPage/>}/>
          {/* A scoring session is a focused screen of its own, so it sits beside ProjectLayout too. */}
          <Route path='projects/:projectId/score' element={<ScorePlantsPage/>}/>
          <Route path='projects/:projectId/populations/:populationId/select' element={<SelectPlantsPage/>}/>
          <Route path='projects/:projectId/populations/:populationId/ai' element={<AiPopulationPage/>}/>
          <Route path='projects/:projectId/populations/:populationId/groups' element={<AiGroupsPage/>}/>
          <Route path='fields' element={<FieldsIndexPage/>}/>
          {/* News and Climate are also public at /news and /climate; inside the app
              they keep the shell so signed-in users don't lose the rail. */}
          <Route path='news' element={<NewsPage/>}/>
          <Route path='climate' element={<ClimatePage/>}/>
          <Route path='account' element={<AccountPage/>}/>
          <Route element={<RequireAdmin/>}>
            <Route path='admin' element={<AdminOverviewPage/>}/>
            <Route path='admin/:section' element={<AdminSectionPage/>}/>
          </Route>
          <Route path='*' element={<NotFoundPage inApp/>}/>
        </Route>
      </Route>
    </Routes>
  );
}

export default App;
